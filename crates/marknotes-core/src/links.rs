use crate::{error::Result, model::NoteMeta, vault::Vault};
use serde::Serialize;
use std::collections::{HashMap, HashSet, VecDeque};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphNode {
    pub id: String,
    pub path: String,
    pub title: String,
    pub degree: usize,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GraphEdge {
    pub source: String,
    pub target: String,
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

        let selected = if let Some(focus) = focus.filter(|f| !f.is_empty()) {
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
            adjacency.keys().cloned().collect()
        };

        let mut selected: Vec<String> = selected.into_iter().collect();
        let mut truncated = false;
        if selected.len() > max_nodes {
            selected.sort_by(|a, b| {
                adjacency.get(b).map_or(0, HashSet::len).cmp(&adjacency.get(a).map_or(0, HashSet::len))
            });
            selected.truncate(max_nodes);
            truncated = true;
        }
        let selected_set: HashSet<String> = selected.iter().cloned().collect();

        let mut nodes = Vec::new();
        let mut edges = Vec::new();
        for path in &selected {
            let path_key = key(path);
            if let Some((meta, _)) = notes.get(&path_key) {
                nodes.push(GraphNode {
                    id: meta.path.clone(),
                    path: meta.path.clone(),
                    title: meta.title.clone(),
                    degree: adjacency.get(path).map_or(0, HashSet::len),
                });
            }
        }
        for (source, targets) in &adjacency {
            if !selected_set.contains(source) {
                continue;
            }
            for target in targets {
                if selected_set.contains(target) {
                    edges.push(GraphEdge {
                        source: source.clone(),
                        target: target.clone(),
                    });
                }
            }
        }
        nodes.sort_by(|a, b| a.path.cmp(&b.path));
        edges.sort_by(|a, b| (&a.source, &a.target).cmp(&(&b.source, &b.target)));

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
