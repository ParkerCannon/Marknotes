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
    Ok((insert_id(frontmatter, &body, newline_for(content), &id), id))
}

fn insert_id(frontmatter: Option<String>, body: &str, newline: &str, id: &str) -> String {
    let existing = frontmatter.unwrap_or_default();
    let updated = if existing.trim().is_empty() {
        format!("id: {id}{newline}")
    } else {
        let trimmed = existing.trim_end_matches(['\r', '\n']);
        format!("{trimmed}{newline}id: {id}{newline}")
    };
    join(&updated, body, newline)
}

/// Returns the note id, if the content has one.
pub fn id(content: &str) -> Option<String> {
    split(content)
        .0
        .and_then(|fm| get_value(&fm, "id"))
        .filter(|id| !id.is_empty())
}

/// Returns the content with its id replaced by (or set to) `id`.
pub fn with_id(content: &str, id: &str) -> String {
    let newline = newline_for(content);
    let (frontmatter, body) = split(content);
    let kept = frontmatter.map(|fm| {
        fm.split_inclusive('\n')
            .filter(|line| line.split_once(':').is_none_or(|(key, _)| key.trim() != "id"))
            .collect::<String>()
    });
    insert_id(kept, &body, newline, id)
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

/// Reads a note's graph color from frontmatter. Accepts `#RGB` or `#RRGGBB`
/// (with or without a leading `#`) and returns a normalized lowercase `#rrggbb`.
pub fn color(content: &str) -> Option<String> {
    let (frontmatter, _) = split(content);
    let value = frontmatter.as_deref().and_then(|fm| get_value(fm, "color"))?;
    normalize_color(&value)
}

pub fn normalize_color(value: &str) -> Option<String> {
    let trimmed = value.trim().trim_start_matches('#');
    let bytes = trimmed.as_bytes();
    let digits = match bytes.len() {
        3 | 6 => bytes,
        _ => return None,
    };
    if !digits.iter().all(|byte| byte.is_ascii_hexdigit()) {
        return None;
    }
    let hex: String = if digits.len() == 3 {
        String::from_utf8_lossy(digits)
            .to_ascii_lowercase()
            .chars()
            .flat_map(|ch| [ch, ch])
            .collect()
    } else {
        String::from_utf8_lossy(digits).to_ascii_lowercase()
    };
    Some(format!("#{hex}"))
}

/// Sets or removes the `color:` property while keeping all other frontmatter,
/// body text, and line endings intact.
pub fn set_color(content: &str, value: Option<&str>) -> Result<String> {
    let normalized = match value {
        Some(raw) if !raw.trim().is_empty() => Some(
            normalize_color(raw).ok_or_else(|| {
                CoreError::Frontmatter(format!("Invalid color: {raw}"))
            })?,
        ),
        _ => None,
    };

    let (frontmatter, body) = split(content);
    let newline = newline_for(content);
    let Some(fm) = frontmatter else {
        if normalized.is_none() {
            return Ok(content.to_string());
        }
        let updated = format!("color: {}{newline}", normalized.unwrap_or_default());
        return Ok(join(&updated, &body, newline));
    };

    let mut lines = Vec::new();
    let mut replaced = false;
    for line in fm.split_inclusive('\n') {
        let ending = if line.ends_with("\r\n") {
            "\r\n"
        } else if line.ends_with('\n') {
            "\n"
        } else {
            ""
        };
        let text = line.trim_end_matches(['\r', '\n']);
        let is_color = text
            .trim()
            .split_once(':')
            .is_some_and(|(key, _)| key.trim() == "color");
        if is_color {
            replaced = true;
            if let Some(ref hex) = normalized {
                lines.push(format!("color: {hex}{ending}"));
            }
        } else {
            lines.push(line.to_string());
        }
    }

    let mut updated = lines.concat();
    if !replaced {
        if let Some(hex) = normalized {
            if !updated.is_empty() && !updated.ends_with('\n') {
                updated.push_str(newline);
            }
            updated.push_str(&format!("color: {hex}{newline}"));
        }
    }
    if updated.trim().is_empty() {
        return Ok(body);
    }
    Ok(join(&updated, &body, newline))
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

    #[test]
    fn reads_and_updates_note_color_without_touching_other_fields() {
        let content = "---\r\nid: 01J00000000000000000000000\r\ntags: [idea]\r\n---\r\n# Body\r\n";
        assert_eq!(color(content), None);
        assert_eq!(normalize_color("#ABC"), Some("#aabbcc".to_string()));
        assert_eq!(normalize_color("red"), None);

        let colored = set_color(content, Some("#4F6F52")).unwrap();
        assert_eq!(color(&colored), Some("#4f6f52".to_string()));
        assert!(colored.contains("id: 01J00000000000000000000000\r\n"));
        assert!(colored.contains("tags: [idea]\r\n"));
        assert!(colored.ends_with("# Body\r\n"));

        let recolored = set_color(&colored, Some("#3f6b8a")).unwrap();
        assert_eq!(color(&recolored), Some("#3f6b8a".to_string()));
        assert!(!recolored.contains("#4f6f52"));

        let cleared = set_color(&recolored, None).unwrap();
        assert_eq!(color(&cleared), None);
        assert!(cleared.contains("tags: [idea]\r\n"));
        assert!(cleared.ends_with("# Body\r\n"));
        assert!(set_color(&cleared, Some("javascript:alert(1)")).is_err());
    }

    #[test]
    fn sets_color_on_notes_without_frontmatter() {
        let content = "# Hello\n\nBody\n";
        let colored = set_color(content, Some("#abc")).unwrap();
        assert_eq!(color(&colored), Some("#aabbcc".to_string()));
        assert!(colored.ends_with("# Hello\n\nBody\n"));
        assert_eq!(set_color(content, None).unwrap(), content);

        // A frontmatter containing only `color` is removed cleanly when cleared.
        let only_color = set_color("# Hello\n", Some("#123456")).unwrap();
        assert_eq!(set_color(&only_color, None).unwrap(), "# Hello\n");
    }
}
