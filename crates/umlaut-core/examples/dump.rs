//! Prints the CST and model of a .puml file: `cargo run -p umlaut-core --example dump -- file.puml`
fn main() {
    let path = std::env::args().nth(1).expect("usage: dump <file.puml>");
    let src = std::fs::read_to_string(path).unwrap();
    let diagram = umlaut_core::read(&src);
    if std::env::var("CST").is_ok() {
        match diagram {
            umlaut_core::Diagram::Class(_) => println!("{:#?}", umlaut_core::parse(&src).syntax()),
            umlaut_core::Diagram::Sequence(_) => {
                println!("{:#?}", umlaut_core::sequence::parser::parse(&src).syntax())
            }
        }
    }
    println!("{}", serde_json::to_string_pretty(&diagram).unwrap());
}
