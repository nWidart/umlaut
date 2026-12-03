//! Applies one refactor and prints the result:
//! `cargo run -p umlaut-core --example refactor -- <file> move <id> [package]`
//! (`rename <id> <name>`, `delete <id>`).
fn main() {
    let a: Vec<String> = std::env::args().skip(1).collect();
    let src = std::fs::read_to_string(&a[0]).unwrap();
    let edits = match a[1].as_str() {
        "move" => umlaut_core::move_element(&src, &a[2], a.get(3).map(String::as_str)),
        "rename" => umlaut_core::rename_element(&src, &a[2], &a[3]),
        "delete" => umlaut_core::delete_element(&src, &a[2]),
        other => panic!("unknown command {other}"),
    };
    print!("{}", umlaut_core::apply(&src, &edits.unwrap()));
}
