use crate::error::{CoreError, Result};
use std::path::Path;
use ulid::Ulid;

pub fn newline_for(content: &str) -> &'static str {
    if content.contains("\r\n") {
        "\r\n"
    } else {
        "\n"
    }
}

/// Splits a document into frontmatter body and remaining content.
/// The delimiter lines are not included in the returned frontmatter.
pub fn split(content: &str) -> (Option<String>, String) {
    let content = content.strip_prefix('\u{feff}').unwrap_or(content);
    let mut lines = content.split_inclusive('\n');
    let Some(first) = lines.next() else {
        return (None, content.to_string());
    };

    if first.trim_end_matches(['\r', '\n']) != "---" {
        return (None, content.to_string());
    }

    let mut frontmatter = String::new();
    for line in lines.by_ref() {
        if line.trim_end_matches(['\r', '\n']) == "---" {
            let body = lines.collect::<String>();
            return (Some(frontmatter), body);
        }
        frontmatter.push_str(line);
    }

    // Unterminated frontmatter: treat the whole document as content.
    (None, content.to_string())
}

pub fn join(frontmatter: &str, body: &str, newline: &str) -> String {
    let mut fm = frontmatter.trim_end_matches(['\r', '\n']).to_string();
    fm.push_str(newline);
    format!("---{newline}{fm}---{newline}{body}")
}

pub fn get_value(frontmatter: &str, key: &str) -> Option<String> {
    for line in frontmatter.lines() {
        let line = line.trim_end_matches('\r').trim();
        let Some((k, v)) = line.split_once(':') else { continue };
        if k.trim() != key {
            continue;
        }
        return Some(unquote(v.trim()));
    }
    None
}

fn unquote(value: &str) -> String {
    let value = value.trim();
    if value.len() >= 2
        && ((value.starts_with('"') && value.ends_with('"'))
            || (value.starts_with('\'') && value.ends_with('\'')))
    {
        value[1..value.len() - 1].to_string()
    } else {
        value.to_string()
    }
}

/// Returns the content plus the note id. The id is inserted if missing.
pub fn ensure_id(content: &str) -> Result<(String, String)> {
    let (frontmatter, body) = split(content);
    if let Some(ref fm) = frontmatter {
        if let Some(id) = get_value(fm, "id") {
            if !id.is_empty() {
                return Ok((content.to_string(), id));
            }
        }
    }

    let id = Ulid::generate().to_string();
    let newline = newline_for(content);
    let existing = frontmatter.unwrap_or_default();
    let updated = if existing.trim().is_empty() {
        format!("id: {id}{newline}")
    } else {
        let trimmed = existing.trim_end_matches(['\r', '\n']);
        format!("{trimmed}{newline}id: {id}{newline}")
    };

    Ok((join(&updated, &body, newline), id))
}

pub fn title(content: &str, path: &Path) -> String {
    let (frontmatter, body) = split(content);

    if let Some(fm) = frontmatter {
        if let Some(title) = get_value(&fm, "title") {
            if !title.is_empty() {
                return title;
            }
        }
    }

    for line in body.lines() {
        let line = line.trim_end_matches('\r').trim();
        if let Some(heading) = line.strip_prefix("# ") {
            let heading = heading.trim();
            if !heading.is_empty() {
                return heading.to_string();
            }
        }
    }

    path.file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("Untitled")
        .to_string()
}

pub fn tags(content: &str) -> Vec<String> {
    let (frontmatter, body) = split(content);
    let mut result = Vec::<String>::new();

    if let Some(fm) = frontmatter {
        let mut in_tags_block = false;
        for line in fm.lines() {
            let line = line.trim_end_matches('\r').trim();
            if let Some(rest) = line.strip_prefix("tags:") {
                in_tags_block = rest.trim().is_empty();
                let rest = rest.trim();
                if rest.starts_with('[') && rest.ends_with(']') {
                    for tag in rest[1..rest.len() - 1].split(',') {
                        let tag = unquote(tag.trim());
                        if !tag.is_empty() && !result.contains(&tag) {
                            result.push(tag);
                        }
                    }
                } else if !rest.is_empty() {
                    let tag = unquote(rest);
                    if !result.contains(&tag) {
                        result.push(tag);
                    }
                }
                continue;
            }
            if in_tags_block {
                if let Some(tag) = line.strip_prefix("- ") {
                    let tag = unquote(tag.trim());
                    if !tag.is_empty() && !result.contains(&tag) {
                        result.push(tag);
                    }
                } else if !line.is_empty() {
                    in_tags_block = false;
                }
            }
        }
    }

    for line in body.lines() {
        for (index, ch) in line.char_indices() {
            if ch != '#' {
                continue;
            }
            if index != 0 && !line[..index].ends_with(char::is_whitespace) {
                continue;
            }
            let rest = &line[index + 1..];
            let tag: String = rest
                .chars()
                .take_while(|c| c.is_alphanumeric() || *c == '_' || *c == '-' || *c == '/')
                .collect();
            if !tag.is_empty() && !result.contains(&tag) {
                result.push(tag);
            }
        }
    }

    result
}

pub fn validate_id(id: &str) -> Result<()> {
    Ulid::from_string(id)
        .map(|_| ())
        .map_err(|_| CoreError::Frontmatter(format!("Invalid ULID: {id}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn splits_frontmatter_from_body() {
        let content = "---\ntitle: Example\n---\n# Hello\n\nBody\n";
        let (frontmatter, body) = split(content);
        assert_eq!(frontmatter.as_deref(), Some("title: Example\n"));
        assert_eq!(body, "# Hello\n\nBody\n");
    }

    #[test]
    fn reads_inline_and_frontmatter_tags() {
        let content = "---\ntags: [front, idea/project]\n---\nSome #inline and #nested/tag text.\n";
        assert_eq!(tags(content), vec!["front", "idea/project", "inline", "nested/tag"]);
    }

    #[test]
    fn ensure_id_preserves_existing_id() {
        let id = Ulid::generate().to_string();
        let content = format!("---\nid: {id}\n---\nBody\n");
        let (updated, actual) = ensure_id(&content).unwrap();
        assert_eq!(updated, content);
        assert_eq!(actual, id);
    }
}
