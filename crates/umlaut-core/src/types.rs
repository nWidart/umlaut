//! Type names mentioned in type parameters and member declarations, so editors can check that
//! the classes they refer to exist. PlantUML treats both as plain text; this is a convenience,
//! not part of the diagram's semantics.

/// Capitalized library types that are never expected to be in a diagram. Lowercase names
/// (`int`, `string`, `void`, ...) are always treated as built-in.
const BUILTIN: &[&str] = &[
    "Object",
    "String",
    "Integer",
    "Long",
    "Short",
    "Byte",
    "Character",
    "Boolean",
    "Double",
    "Float",
    "Number",
    "Void",
    "List",
    "Set",
    "Map",
    "Collection",
    "Iterable",
    "Iterator",
    "Optional",
    "Stream",
    "BigDecimal",
    "BigInteger",
    "UUID",
    "Date",
    "LocalDate",
    "LocalDateTime",
    "LocalTime",
    "Instant",
    "Duration",
    "ZonedDateTime",
    "OffsetDateTime",
    "Array",
    "Any",
    "Unit",
    "Nothing",
];

fn is_ident_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_' || c == '$' || c == '.'
}

/// Splits on commas that are not nested inside `<>`, `()` or `[]`.
fn split_top(text: &str) -> Vec<&str> {
    let (mut depth, mut start, mut parts) = (0i32, 0, Vec::new());
    for (i, c) in text.char_indices() {
        match c {
            '<' | '(' | '[' => depth += 1,
            '>' | ')' | ']' => depth -= 1,
            ',' if depth == 0 => {
                parts.push(&text[start..i]);
                start = i + 1;
            }
            _ => {}
        }
    }
    parts.push(&text[start..]);
    parts
        .into_iter()
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect()
}

fn idents(type_expr: &str) -> impl Iterator<Item = &str> {
    type_expr
        .split(|c: char| !is_ident_char(c))
        .map(|s| s.trim_matches('.'))
        .filter(|s| !s.is_empty())
}

/// Type variables declared by a type-parameter list (`T`, `K extends Comparable<K>`).
fn type_vars(generics: &str) -> Vec<&str> {
    split_top(generics)
        .into_iter()
        .filter_map(|p| {
            let mut words = p.split_whitespace();
            let first = words.next()?;
            let declares = words.next().is_some_and(|w| w == "extends" || w == "super");
            let single_letter = first.len() == 1 && first.chars().all(|c| c.is_ascii_uppercase());
            (declares || single_letter).then_some(first)
        })
        .collect()
}

fn collect<'a>(exprs: impl IntoIterator<Item = &'a str>, vars: &[&str]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for name in exprs.into_iter().flat_map(idents) {
        let skip = name.starts_with(|c: char| !c.is_uppercase())
            || matches!(name, "extends" | "super")
            || vars.contains(&name)
            || BUILTIN.contains(&name)
            || out.iter().any(|o| o == name);
        if !skip {
            out.push(name.to_string());
        }
    }
    out
}

/// Types referenced by a type-parameter list, excluding the type variables it declares.
pub fn generic_refs(generics: &str) -> Vec<String> {
    let vars = type_vars(generics);
    let exprs = split_top(generics).into_iter().map(|p| {
        match p.split_once(" extends ").or(p.split_once(" super ")) {
            Some((_, bound)) => bound,
            None => p,
        }
    });
    collect(exprs, &vars)
}

/// The type part of `name: Type` or `Type name`; a single word is a type only when capitalized.
fn typed(part: &str) -> Option<&str> {
    let part = part.trim();
    if let Some((_, ty)) = part.split_once(':') {
        return Some(ty);
    }
    match part.rsplit_once(char::is_whitespace) {
        Some((ty, _name)) => Some(ty),
        None => part.starts_with(|c: char| c.is_uppercase()).then_some(part),
    }
}

/// Whether a member line of a class body is a separator (`--`, `.. title ..`, `==`, `__`).
pub(crate) fn is_separator(member: &str) -> bool {
    let member = member.trim_start();
    ["--", "..", "==", "__"]
        .iter()
        .any(|s| member.starts_with(s))
}

/// Types referenced by a member line (`+find(id: Long): Future<List<Manifest>>`, `-name: String`,
/// `Manifest get(Criteria c)`), excluding the type variables of the class's `generics`.
/// Not meaningful for enum constants, which look like capitalized types.
pub fn member_refs(member: &str, generics: &str) -> Vec<String> {
    let mut text = member.trim();
    while let Some(rest) = text
        .strip_prefix('{')
        .and_then(|t| t.split_once('}'))
        .map(|(_, r)| r.trim_start())
    {
        text = rest; // {static}, {abstract}, {field}, {method}
    }
    let text = text.trim_start_matches(['+', '-', '#', '~']).trim();
    if is_separator(text) {
        return Vec::new();
    }
    let vars = type_vars(generics);
    let mut exprs: Vec<&str> = Vec::new();
    match (text.find('('), text.rfind(')')) {
        (Some(open), Some(close)) if close > open => {
            let before = text[..open].trim();
            if let Some((ret, _name)) = before.rsplit_once(char::is_whitespace) {
                exprs.push(ret); // Java style: `Type name(...)`
            }
            exprs.extend(
                split_top(&text[open + 1..close])
                    .into_iter()
                    .filter_map(typed),
            );
            exprs.push(text[close + 1..].trim_start().trim_start_matches(':'));
        }
        _ => exprs.extend(typed(text)),
    }
    collect(exprs, &vars)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generics() {
        assert_eq!(generic_refs("Crate"), ["Crate"]);
        assert_eq!(generic_refs("T"), Vec::<String>::new());
        assert_eq!(generic_refs("K extends Comparable<K>, V"), ["Comparable"]);
        assert_eq!(generic_refs("Map<String, Voyage>"), ["Voyage"]);
    }

    #[test]
    fn members() {
        assert_eq!(member_refs("+getByCriteria(): Manifest", ""), ["Manifest"]);
        assert_eq!(
            member_refs(
                "+getManifestsForBerth(berthNumber): Future<List<Manifest>>",
                ""
            ),
            ["Future", "Manifest"]
        );
        assert_eq!(
            member_refs("+find(criteria: Criteria, page: int): Page<T>", "T"),
            ["Criteria", "Page"]
        );
        assert_eq!(
            member_refs("{static} -cache: Map<Long, Voyage>", ""),
            ["Voyage"]
        );
        assert_eq!(
            member_refs("Manifest get(Criteria c)", ""),
            ["Manifest", "Criteria"]
        );
        assert_eq!(member_refs("-name", ""), Vec::<String>::new());
        assert_eq!(member_refs("-- private --", ""), Vec::<String>::new());
    }
}
