use crate::{
    error::{CoreError, Result},
    frontmatter,
    links::extract_links,
    vault::Vault,
};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::{Value, json};
use std::{cmp::Ordering, collections::HashMap, fs};

fn default_version() -> u8 {
    1
}

fn default_limit() -> usize {
    100
}

fn default_conditions() -> Value {
    Value::Null
}

#[derive(Debug, Clone, Copy, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum SortDirection {
    #[default]
    Asc,
    Desc,
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SortSpec {
    pub field: String,
    #[serde(default)]
    pub direction: SortDirection,
}

fn deserialize_sort<'de, D>(deserializer: D) -> std::result::Result<Vec<SortSpec>, D::Error>
where
    D: Deserializer<'de>,
{
    let value = Value::deserialize(deserializer)?;
    match value {
        Value::String(text) => {
            let mut parts = text.split_whitespace();
            let field = parts.next().unwrap_or_default().to_string();
            let direction = if parts.any(|part| part.eq_ignore_ascii_case("desc")) {
                SortDirection::Desc
            } else {
                SortDirection::Asc
            };
            Ok(vec![SortSpec { field, direction }])
        }
        other => serde_json::from_value(other).map_err(serde::de::Error::custom),
    }
}

#[derive(Debug, Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Query {
    #[serde(default = "default_version")]
    pub version: u8,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(rename = "where", default = "default_conditions")]
    pub conditions: Value,
    #[serde(default, deserialize_with = "deserialize_sort")]
    pub sort: Vec<SortSpec>,
    #[serde(default)]
    pub columns: Vec<String>,
    #[serde(default = "default_limit")]
    pub limit: usize,
}

impl Default for Query {
    fn default() -> Self {
        Self {
            version: 1,
            name: None,
            conditions: Value::Null,
            sort: Vec::new(),
            columns: Vec::new(),
            limit: default_limit(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryCell {
    pub field: String,
    pub value: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryRow {
    pub path: String,
    pub title: String,
    pub cells: Vec<QueryCell>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueryResult {
    pub columns: Vec<String>,
    pub rows: Vec<QueryRow>,
    pub total: usize,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedQuery {
    pub path: String,
    pub note_title: String,
    pub name: String,
    pub query: Query,
}

#[derive(Debug, Clone)]
struct Record {
    path: String,
    title: String,
    tags: Vec<String>,
    modified: String,
    content: String,
    links: Vec<String>,
    properties: HashMap<String, Value>,
}

impl Record {
    fn field(&self, field: &str) -> Value {
        match field {
            "path" => json!(self.path),
            "title" => json!(self.title),
            "tags" => json!(self.tags),
            "modified" => json!(self.modified),
            "content" => json!(self.content),
            "links" => json!(self.links),
            _ => {
                let key = field
                    .strip_prefix("frontmatter.")
                    .or_else(|| field.strip_prefix("properties."))
                    .unwrap_or(field);
                self.properties.get(key).cloned().unwrap_or(Value::Null)
            }
        }
    }
}

pub fn parse_query(raw: &str) -> Result<Query> {
    let query: Query = serde_json::from_str(raw)?;
    if query.version != 1 {
        return Err(CoreError::Query(format!(
            "Unsupported MQL version {}",
            query.version
        )));
    }
    Ok(query)
}

impl Vault {
    pub fn run_query(&self, query: &Query) -> Result<QueryResult> {
        let mut records = self.records()?;
        records.retain(|record| matches(record, &query.conditions));

        if !query.sort.is_empty() {
            records.sort_by(|a, b| {
                for spec in &query.sort {
                    let left = a.field(&spec.field);
                    let right = b.field(&spec.field);
                    let order = compare_values(&left, &right);
                    let order = if spec.direction == SortDirection::Desc {
                        order.reverse()
                    } else {
                        order
                    };
                    if order != Ordering::Equal {
                        return order;
                    }
                }
                a.path.cmp(&b.path)
            });
        }

        let total = records.len();
        let columns = if query.columns.is_empty() {
            vec![
                "title".to_string(),
                "path".to_string(),
                "modified".to_string(),
                "tags".to_string(),
            ]
        } else {
            query.columns.clone()
        };

        let truncated = total > query.limit;
        let rows = records
            .into_iter()
            .take(query.limit)
            .map(|record| QueryRow {
                path: record.path.clone(),
                title: record.title.clone(),
                cells: columns
                    .iter()
                    .map(|field| QueryCell {
                        field: field.clone(),
                        value: display_value(&record.field(field)),
                    })
                    .collect(),
            })
            .collect();

        Ok(QueryResult {
            columns,
            rows,
            total,
            truncated,
        })
    }

    pub fn saved_queries(&self) -> Result<Vec<SavedQuery>> {
        let mut result = Vec::new();
        for meta in self.list_notes(None)? {
            let content = fs::read_to_string(self.root().join(&meta.path))?;
            let (_, body) = frontmatter::split(&content);
            for block in query_blocks(&body) {
                let Ok(query) = parse_query(&block) else { continue };
                let name = query
                    .name
                    .clone()
                    .unwrap_or_else(|| meta.title.clone());
                result.push(SavedQuery {
                    path: meta.path.clone(),
                    note_title: meta.title.clone(),
                    name,
                    query,
                });
            }
        }
        Ok(result)
    }

    fn records(&self) -> Result<Vec<Record>> {
        let mut records = Vec::new();
        for meta in self.list_notes(None)? {
            let content = fs::read_to_string(self.root().join(&meta.path))?;
            let mut properties = frontmatter_values(&content);
            let mut tags = string_list(properties.get("tags"));
            for tag in frontmatter::tags(&content) {
                if !tags.contains(&tag) {
                    tags.push(tag);
                }
            }
            properties.insert("tags".to_string(), json!(tags));
            properties.insert("title".to_string(), json!(meta.title));
            properties.insert("path".to_string(), json!(meta.path));
            records.push(Record {
                path: meta.path.clone(),
                title: meta.title.clone(),
                tags,
                modified: meta.modified.clone(),
                links: extract_links(&content),
                content,
                properties,
            });
        }
        Ok(records)
    }
}

fn query_blocks(body: &str) -> Vec<String> {
    let mut blocks = Vec::new();
    let mut current: Option<String> = None;
    for line in body.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with("```") {
            if let Some(block) = current.take() {
                if !block.trim().is_empty() {
                    blocks.push(block);
                }
            } else if trimmed.contains("marknotes-query") {
                current = Some(String::new());
            }
            continue;
        }
        if let Some(block) = &mut current {
            block.push_str(line);
            block.push('\n');
        }
    }
    blocks
}

fn frontmatter_values(content: &str) -> HashMap<String, Value> {
    let mut values = HashMap::new();
    let Some(frontmatter_text) = frontmatter::split(content).0 else {
        return values;
    };

    let mut list_key: Option<String> = None;
    for raw in frontmatter_text.lines() {
        let line = raw.trim_end_matches('\r').trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        if let Some(item) = line.strip_prefix("- ") {
            if let Some(key) = list_key.clone() {
                let entry = values.entry(key).or_insert_with(|| json!([]));
                if let Value::Array(items) = entry {
                    items.push(parse_scalar(item));
                }
            }
            continue;
        }
        let Some((key, value)) = line.split_once(':') else {
            list_key = None;
            continue;
        };
        let key = key.trim().to_string();
        let value = value.trim();
        if value.is_empty() {
            values.insert(key.clone(), json!([]));
            list_key = Some(key);
        } else {
            values.insert(key, parse_scalar(value));
            list_key = None;
        }
    }
    values
}

fn parse_scalar(value: &str) -> Value {
    let value = value.trim();
    if value.starts_with('[') && value.ends_with(']') {
        let inner = &value[1..value.len() - 1];
        return json!(inner
            .split(',')
            .map(unquote)
            .filter(|item| !item.is_empty())
            .collect::<Vec<_>>());
    }
    if value.eq_ignore_ascii_case("true") {
        return json!(true);
    }
    if value.eq_ignore_ascii_case("false") {
        return json!(false);
    }
    if value.eq_ignore_ascii_case("null") || value.is_empty() {
        return Value::Null;
    }
    if let Ok(number) = value.parse::<f64>() {
        return json!(number);
    }
    json!(unquote(value))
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

fn string_list(value: Option<&Value>) -> Vec<String> {
    match value {
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| match item {
                Value::String(text) => text.clone(),
                other => display_value(other),
            })
            .filter(|item| !item.is_empty())
            .collect(),
        Some(Value::String(text)) if !text.is_empty() => vec![text.clone()],
        _ => Vec::new(),
    }
}

fn matches(record: &Record, conditions: &Value) -> bool {
    let Value::Object(map) = conditions else {
        return true;
    };
    for (key, expected) in map {
        let matched = match key.as_str() {
            "$and" => as_conditions(expected).is_none_or(|items| items.iter().all(|item| matches(record, item))),
            "$or" => as_conditions(expected).is_some_and(|items| items.iter().any(|item| matches(record, item))),
            "$not" => !matches(record, expected),
            _ => value_matches(&record.field(key), expected),
        };
        if !matched {
            return false;
        }
    }
    true
}

fn as_conditions(value: &Value) -> Option<&Vec<Value>> {
    match value {
        Value::Array(items) => Some(items),
        _ => None,
    }
}

fn value_matches(actual: &Value, expected: &Value) -> bool {
    if let Value::Object(operators) = expected {
        if !operators.is_empty() && operators.keys().all(|key| key.starts_with('$')) {
            return operators
                .iter()
                .all(|(operator, value)| operator_matches(actual, operator, value));
        }
    }
    equals(actual, expected)
}

fn operator_matches(actual: &Value, operator: &str, expected: &Value) -> bool {
    match operator {
        "$eq" => equals(actual, expected),
        "$ne" => !equals(actual, expected),
        "$contains" => contains(actual, expected),
        "$startsWith" => starts_or_ends(actual, expected, true),
        "$endsWith" => starts_or_ends(actual, expected, false),
        "$in" => matches!(expected, Value::Array(items) if items.iter().any(|item| equals(actual, item))),
        "$exists" => match expected {
            Value::Bool(true) => !actual.is_null(),
            Value::Bool(false) => actual.is_null(),
            _ => false,
        },
        "$gt" => compare_values(actual, expected) == Ordering::Greater,
        "$gte" => compare_values(actual, expected) != Ordering::Less,
        "$lt" => compare_values(actual, expected) == Ordering::Less,
        "$lte" => compare_values(actual, expected) != Ordering::Greater,
        _ => false,
    }
}

fn equals(left: &Value, right: &Value) -> bool {
    match (left, right) {
        (Value::String(left), Value::String(right)) => left.eq_ignore_ascii_case(right),
        (Value::Number(left), Value::Number(right)) => left.as_f64() == right.as_f64(),
        (Value::Array(left), Value::Array(right)) => {
            left.len() == right.len()
                && left
                    .iter()
                    .all(|item| right.iter().any(|other| equals(item, other)))
        }
        (Value::Null, Value::Null) => true,
        _ => left == right,
    }
}

fn contains(actual: &Value, needle: &Value) -> bool {
    match (actual, needle) {
        (Value::String(text), Value::String(part)) => text.to_lowercase().contains(&part.to_lowercase()),
        (Value::Array(items), _) => items.iter().any(|item| equals(item, needle) || contains(item, needle)),
        (_, Value::Array(parts)) => parts.iter().any(|part| contains(actual, part)),
        _ => false,
    }
}

fn starts_or_ends(actual: &Value, expected: &Value, starts: bool) -> bool {
    match (actual, expected) {
        (Value::Array(items), _) => items
            .iter()
            .any(|item| starts_or_ends(item, expected, starts)),
        (Value::String(text), Value::String(part)) => {
            let text = text.to_lowercase();
            let part = part.to_lowercase();
            if starts { text.starts_with(&part) } else { text.ends_with(&part) }
        }
        _ => false,
    }
}

fn compare_values(left: &Value, right: &Value) -> Ordering {
    if let (Some(left), Some(right)) = (left.as_f64(), right.as_f64()) {
        return left.partial_cmp(&right).unwrap_or(Ordering::Equal);
    }
    match (left, right) {
        (Value::String(left), Value::String(right)) => {
            left.to_lowercase().cmp(&right.to_lowercase())
        }
        (Value::Null, Value::Null) => Ordering::Equal,
        (Value::Null, _) => Ordering::Less,
        (_, Value::Null) => Ordering::Greater,
        _ => left.to_string().cmp(&right.to_string()),
    }
}

fn display_value(value: &Value) -> String {
    match value {
        Value::String(text) => text.clone(),
        Value::Array(items) => items
            .iter()
            .map(display_value)
            .filter(|item| !item.is_empty())
            .collect::<Vec<_>>()
            .join(", "),
        Value::Null => String::new(),
        Value::Bool(flag) => flag.to_string(),
        Value::Number(number) => number.to_string(),
        Value::Object(_) => value.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use ulid::Ulid;

    fn temp_vault() -> (std::path::PathBuf, Vault) {
        let root = std::env::temp_dir().join(format!("marknotes-query-test-{}", Ulid::generate()));
        let vault = Vault::open(&root).unwrap();
        (root, vault)
    }

    #[test]
    fn query_filters_and_sorts_notes() {
        let (root, vault) = temp_vault();
        fs::write(
            root.join("alpha.md"),
            "---\ntitle: Alpha\nstatus: active\ntags: [idea]\n---\n# Alpha\n\nBody\n",
        )
        .unwrap();
        fs::write(
            root.join("beta.md"),
            "---\ntitle: Beta\nstatus: done\ntags: [idea]\n---\n# Beta\n\nLinks [[Alpha]]\n",
        )
        .unwrap();

        let query = parse_query(
            r#"{"version":1,"where":{"tags":{"$contains":"idea"},"status":"active"},"sort":"title desc","columns":["title","status","tags"]}"#,
        )
        .unwrap();
        let result = vault.run_query(&query).unwrap();
        assert_eq!(result.total, 1);
        assert_eq!(result.rows[0].title, "Alpha");
        assert_eq!(result.rows[0].cells[1].value, "active");

        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn extracts_saved_query_blocks() {
        let (root, vault) = temp_vault();
        fs::write(
            root.join("queries.md"),
            "# Queries\n\n```marknotes-query\n{\"version\":1,\"name\":\"Active ideas\",\"where\":{\"status\":\"active\"}}\n```\n",
        )
        .unwrap();

        let saved = vault.saved_queries().unwrap();
        assert_eq!(saved.len(), 1);
        assert_eq!(saved[0].name, "Active ideas");
        assert_eq!(saved[0].query.version, 1);

        fs::remove_dir_all(root).unwrap();
    }
}
