use crate::{error::Result, model::NoteMeta, vault::Vault};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};

const NODE_NOTE: &str = "note";
const NODE_FOLDER: &str = "folder";
const EDGE_LINK: &str = "link";
const EDGE_CONTAINS: &str = "contains";
const EDGE_SIBLING: &str = "sibling";

fn parent_path(path: &str) -> Option<&str> {
    path.rsplit_once('/').map(|(parent, _)| parent)
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub path: String,
    pub title: String,
    pub kind: String,
    pub color: Option<String>,
    pub degree: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphData {
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
    pub unresolved: Vec<String>,
    pub total_notes: usize,
    pub truncated: bool,
}

/// Extracts wikilink and Markdown link targets from note content.
pub fn extract_links(content: &str) -> Vec<String> {
    let mut targets = Vec::new();
    let bytes = content.as_bytes();
    let mut index = 0;

    while index < bytes.len() {
        if !content.is_char_boundary(index) {
            index += 1;
            continue;
        }
        if content[index..].starts_with("[[") {
            if let Some(end) = content[index + 2..].find("]]") {
                let raw = &content[index + 2..index + 2 + end];
                let target = normalize_target(raw);
                if !target.is_empty() {
                    targets.push(target);
                }
                index += 2 + end + 2;
                continue;
            }
        }

        if content[index..].starts_with("](") {
            if let Some(end) = content[index + 2..].find(')') {
                let raw = &content[index + 2..index + 2 + end];
                let target = raw
                    .trim()
                    .trim_start_matches('<')
                    .trim_end_matches('>')
                    .split('#')
                    .next()
                    .unwrap_or("")
                    .trim();
                if !target.is_empty()
                    && !target.starts_with("http://")
                    && !target.starts_with("https://")
                    && !target.starts_with("mailto:")
                {
                    let target = target.trim_end_matches(".md").to_string();
                    if !target.is_empty() {
                        targets.push(target);
                    }
                }
                index += 2 + end + 1;
                continue;
            }
        }

        index += 1;
    }

    targets
}

fn normalize_target(raw: &str) -> String {
    let target = raw.split('|').next().unwrap_or("").split('#').next().unwrap_or("");
    target.trim().trim_end_matches(".md").to_string()
}

fn key(value: &str) -> String {
    value.trim().to_lowercase().replace('\\', "/")
}

impl Vault {
    pub fn graph(
        &self,
        focus: Option<&str>,
        depth: usize,
        max_nodes: usize,
    ) -> Result<GraphData> {
        let metas = self.list_notes(None)?;
        let folders = self.list_folders()?;
        let folder_colors: HashMap<String, String> = folders
            .iter()
            .filter_map(|folder| folder.color.as_ref().map(|color| (folder.path.clone(), color.clone())))
            .collect();
        let folder_paths: HashSet<&str> = folders.iter().map(|folder| folder.path.as_str()).collect();
        let mut notes = HashMap::<String, (NoteMeta, String)>::new();
        let mut aliases = HashMap::<String, String>::new();

        for meta in &metas {
            let content = std::fs::read_to_string(self.root().join(&meta.path))?;
            let path_key = key(&meta.path);
            let stem_key = key(
                meta.path
                    .rsplit('/')
                    .next()
                    .unwrap_or(&meta.path)
                    .trim_end_matches(".md"),
            );
            let title_key = key(&meta.title);
            aliases.entry(path_key.clone()).or_insert_with(|| meta.path.clone());
            aliases.entry(stem_key).or_insert_with(|| meta.path.clone());
            aliases.entry(title_key).or_insert_with(|| meta.path.clone());
            notes.insert(path_key, (meta.clone(), content));
        }

        let mut adjacency = HashMap::<String, HashSet<String>>::new();
        let mut unresolved = HashSet::<String>::new();

        for (path_key, (_, content)) in &notes {
            let note_path = aliases.get(path_key).cloned().unwrap_or_else(|| path_key.clone());
            let neighbors = adjacency.entry(note_path.clone()).or_default();
            for target in extract_links(content) {
                if let Some(resolved) = aliases.get(&key(&target)) {
                    if resolved != &note_path {
                        neighbors.insert(resolved.clone());
                    }
                } else {
                    unresolved.insert(target);
                }
            }
        }

        // Folder containment lines (parent folder -> child folder / note).
        let mut contains_edges = Vec::<(String, String)>::new();
        for folder in &folders {
            if let Some(parent) = &folder.parent {
                contains_edges.push((parent.clone(), folder.path.clone()));
            }
        }
        for meta in &metas {
            if let Some(parent) = parent_path(&meta.path).filter(|p| folder_paths.contains(p)) {
                contains_edges.push((parent.to_string(), meta.path.clone()));
            }
        }

        // Direct note-to-note lines chaining siblings inside each folder.
        let mut siblings = HashMap::<String, Vec<String>>::new();
        for meta in &metas {
            siblings
                .entry(parent_path(&meta.path).unwrap_or("").to_string())
                .or_default()
                .push(meta.path.clone());
        }
        let mut sibling_edges = Vec::<(String, String)>::new();
        for group in siblings.values_mut() {
            group.sort();
            for pair in group.windows(2) {
                sibling_edges.push((pair[0].clone(), pair[1].clone()));
            }
        }

        let focus_key = focus.filter(|f| !f.is_empty()).map(key);
        let folder_focus = focus_key.as_deref().and_then(|target| {
            folders
                .iter()
                .find(|folder| key(&folder.path) == target)
                .map(|folder| folder.path.clone())
        });

        let selected_notes: HashSet<String> = if let Some(folder) = &folder_focus {
            let prefix = format!("{folder}/");
            metas
                .iter()
                .filter(|meta| meta.path.starts_with(&prefix))
                .map(|meta| meta.path.clone())
                .collect()
        } else if let Some(focus) = focus.filter(|f| !f.is_empty()) {
            let start = aliases
                .get(&key(focus))
                .cloned()
                .unwrap_or_else(|| focus.to_string());
            let mut seen = HashSet::new();
            let mut queue = VecDeque::from([(start.clone(), 0usize)]);
            seen.insert(start.clone());
            while let Some((current, current_depth)) = queue.pop_front() {
                if current_depth >= depth {
                    continue;
                }
                if let Some(neighbors) = adjacency.get(&current) {
                    for neighbor in neighbors {
                        if seen.insert(neighbor.clone()) {
                            queue.push_back((neighbor.clone(), current_depth + 1));
                        }
                    }
                }
            }
            seen
        } else {
            metas.iter().map(|meta| meta.path.clone()).collect()
        };

        let mut selected_folders = HashSet::<String>::new();
        for path in &selected_notes {
            let mut current = parent_path(path);
            while let Some(parent) = current {
                if !folder_paths.contains(parent) {
                    break;
                }
                selected_folders.insert(parent.to_string());
                current = parent_path(parent);
            }
        }
        if let Some(folder) = &folder_focus {
            let mut current = Some(folder.as_str());
            while let Some(part) = current {
                selected_folders.insert(part.to_string());
                current = parent_path(part);
            }
            let prefix = format!("{folder}/");
            for folder_meta in &folders {
                if folder_meta.path == *folder || folder_meta.path.starts_with(&prefix) {
                    selected_folders.insert(folder_meta.path.clone());
                }
            }
        } else if focus.is_none() {
            for folder_meta in &folders {
                selected_folders.insert(folder_meta.path.clone());
            }
        }

        let mut note_list: Vec<String> = selected_notes.into_iter().collect();
        let mut truncated = false;
        let folder_budget = max_nodes.saturating_sub(note_list.len().min(max_nodes));
        let note_budget = max_nodes.saturating_sub(folder_budget.min(selected_folders.len()));
        if note_list.len() > note_budget {
            note_list.sort_by(|a, b| {
                adjacency
                    .get(b)
                    .map_or(0, HashSet::len)
                    .cmp(&adjacency.get(a).map_or(0, HashSet::len))
                    .then_with(|| a.cmp(b))
            });
            note_list.truncate(note_budget);
            truncated = true;
        }

        // Keep ancestor folders of retained notes first so containment lines stay connected.
        let mut required_folders = HashSet::<String>::new();
        for path in &note_list {
            let mut current = parent_path(path);
            while let Some(parent) = current {
                if !folder_paths.contains(parent) {
                    break;
                }
                required_folders.insert(parent.to_string());
                current = parent_path(parent);
            }
        }
        let by_depth = |a: &String, b: &String| {
            a.matches('/').count().cmp(&b.matches('/').count()).then_with(|| a.cmp(b))
        };
        let mut required: Vec<String> = required_folders.into_iter().collect();
        let mut optional: Vec<String> = selected_folders
            .difference(&required.iter().cloned().collect())
            .cloned()
            .collect();
        required.sort_by(by_depth);
        optional.sort_by(by_depth);
        let mut folder_list = required;
        folder_list.extend(optional);
        let allowed_folders = max_nodes.saturating_sub(note_list.len());
        if folder_list.len() > allowed_folders {
            folder_list.truncate(allowed_folders);
            truncated = true;
        }
        let selected_set: HashSet<String> = note_list.iter().chain(folder_list.iter()).cloned().collect();

        let mut contains_count = HashMap::<String, usize>::new();
        for (source, target) in &contains_edges {
            if selected_set.contains(source) && selected_set.contains(target) {
                *contains_count.entry(source.clone()).or_default() += 1;
            }
        }

        let mut nodes = Vec::new();
        for path in &folder_list {
            if let Some(folder) = folders.iter().find(|folder| &folder.path == path) {
                nodes.push(GraphNode {
                    id: folder.path.clone(),
                    path: folder.path.clone(),
                    title: folder.name.clone(),
                    kind: NODE_FOLDER.to_string(),
                    color: folder_colors.get(&folder.path).cloned(),
                    degree: contains_count.get(path).copied().unwrap_or(0),
                });
            }
        }
        for path in &note_list {
            let path_key = key(path);
            if let Some((meta, _)) = notes.get(&path_key) {
                nodes.push(GraphNode {
                    id: meta.path.clone(),
                    path: meta.path.clone(),
                    title: meta.title.clone(),
                    kind: NODE_NOTE.to_string(),
                    color: meta.color.clone(),
                    degree: adjacency.get(path).map_or(0, HashSet::len),
                });
            }
        }

        let mut edge_keys = HashSet::<(String, String, String)>::new();
        let mut edges = Vec::new();
        let mut push_edge = |source: String, target: String, kind: &str| {
            if selected_set.contains(&source) && selected_set.contains(&target)
                && edge_keys.insert((source.clone(), target.clone(), kind.to_string()))
            {
                edges.push(GraphEdge {
                    source,
                    target,
                    kind: kind.to_string(),
                });
            }
        };
        for (source, targets) in &adjacency {
            for target in targets {
                push_edge(source.clone(), target.clone(), EDGE_LINK);
            }
        }
        for (source, target) in &contains_edges {
            push_edge(source.clone(), target.clone(), EDGE_CONTAINS);
        }
        for (source, target) in &sibling_edges {
            push_edge(source.clone(), target.clone(), EDGE_SIBLING);
        }
        nodes.sort_by(|a, b| a.path.cmp(&b.path));
        edges.sort_by(|a, b| {
            (&a.kind, &a.source, &a.target).cmp(&(&b.kind, &b.source, &b.target))
        });

        let mut unresolved: Vec<String> = unresolved.into_iter().collect();
        unresolved.sort();
        Ok(GraphData {
            nodes,
            edges,
            unresolved,
            total_notes: metas.len(),
            truncated,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use ulid::Ulid;

    fn temp_vault() -> (std::path::PathBuf, Vault) {
        let root = std::env::temp_dir().join(format!("marknotes-graph-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        (root, vault)
    }

    #[test]
    fn graph_includes_folder_hierarchy_sibling_links_and_note_colors() {
        let (root, vault) = temp_vault();
        fs::create_dir_all(root.join("Projects").join("2026").join("Empty")).unwrap();
        fs::write(
            root.join("Projects").join("Alpha.md"),
            "---\ncolor: #4f6f52\n---\n# Alpha\nSee [[Beta]].\n",
        )
        .unwrap();
        fs::write(root.join("Projects").join("Beta.md"), "# Beta\n").unwrap();
        fs::write(
            root.join("Projects").join("2026").join("Roadmap.md"),
            "# Roadmap\n",
        )
        .unwrap();

        let data = vault.graph(None, 1, 100).unwrap();
        assert_eq!(data.total_notes, 3);
        assert!(!data.truncated);

        let folders: Vec<&GraphNode> = data.nodes.iter().filter(|n| n.kind == NODE_FOLDER).collect();
        let paths: Vec<&str> = folders.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(
            paths,
            vec!["Projects", "Projects/2026", "Projects/2026/Empty"]
        );
        let alpha = data.nodes.iter().find(|n| n.title == "Alpha").unwrap();
        assert_eq!(alpha.color.as_deref(), Some("#4f6f52"));

        let contains: Vec<(&str, &str)> = data
            .edges
            .iter()
            .filter(|e| e.kind == EDGE_CONTAINS)
            .map(|e| (e.source.as_str(), e.target.as_str()))
            .collect();
        assert!(contains.contains(&("Projects", "Projects/2026")));
        assert!(contains.contains(&("Projects/2026", "Projects/2026/Empty")));
        assert!(contains.contains(&("Projects", "Projects/Alpha.md")));
        assert!(contains.contains(&("Projects/2026", "Projects/2026/Roadmap.md")));

        let siblings: Vec<(&str, &str)> = data
            .edges
            .iter()
            .filter(|e| e.kind == EDGE_SIBLING)
            .map(|e| (e.source.as_str(), e.target.as_str()))
            .collect();
        assert_eq!(siblings, vec![("Projects/Alpha.md", "Projects/Beta.md")]);

        assert!(data
            .edges
            .iter()
            .any(|e| e.kind == EDGE_LINK
                && e.source == "Projects/Alpha.md"
                && e.target == "Projects/Beta.md"));

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn local_focus_keeps_ancestor_folders_connected() {
        let (root, vault) = temp_vault();
        fs::create_dir_all(root.join("Projects").join("2026")).unwrap();
        fs::write(root.join("Projects").join("Alpha.md"), "# Alpha\n").unwrap();
        fs::write(
            root.join("Projects").join("2026").join("Roadmap.md"),
            "# Roadmap\nSee [[Alpha]].\n",
        )
        .unwrap();

        let data = vault.graph(Some("Projects/2026/Roadmap.md"), 1, 100).unwrap();
        let note_paths: Vec<&str> = data
            .nodes
            .iter()
            .filter(|n| n.kind == NODE_NOTE)
            .map(|n| n.path.as_str())
            .collect();
        assert_eq!(note_paths, vec!["Projects/2026/Roadmap.md", "Projects/Alpha.md"]);
        assert!(data.nodes.iter().any(|n| n.path == "Projects"));
        assert!(data.nodes.iter().any(|n| n.path == "Projects/2026"));
        assert!(data.edges.iter().any(|e| e.kind == EDGE_CONTAINS
            && e.source == "Projects/2026"
            && e.target == "Projects/2026/Roadmap.md"));

        let folder_focus = vault.graph(Some("Projects"), 1, 100).unwrap();
        assert_eq!(folder_focus.nodes.iter().filter(|n| n.kind == NODE_NOTE).count(), 2);
        assert!(folder_focus.nodes.iter().any(|n| n.path == "Projects/2026"));

        fs::remove_dir_all(root).unwrap();
    }
}
