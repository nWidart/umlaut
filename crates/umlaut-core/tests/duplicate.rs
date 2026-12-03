use std::collections::BTreeMap;

use umlaut_core::{analyze, apply, duplicate_elements};

const SRC: &str = "@startuml
package shop {
    ' the order
    class Order <<Entity>> extends Base {
        -id: long
        +total(): Money
    }
    class Line
    class Base
    Order \"1\" *-- \"many\" Line : lines >
    Order --> Customer
    note right of Order : keep
}
@enduml
";

fn ids(v: &[&str]) -> Vec<String> {
    v.iter().map(|s| s.to_string()).collect()
}

#[test]
fn duplicate_copies_declarations_relations_between_copies_and_positions() {
    let positions = BTreeMap::from([("shop.Order".to_string(), [10.0, 20.0])]);
    let d = duplicate_elements(SRC, &ids(&["shop.Order", "shop.Line"]), &positions).unwrap();
    assert_eq!(d.ids, ids(&["shop.Order2", "shop.Line2"]));
    let out = apply(SRC, &d.edits);
    assert!(out.starts_with("@startuml\npackage shop {\n    ' the order\n    class Order <<Entity>> extends Base {\n        -id: long\n        +total(): Money\n    }\n    class Order2 <<Entity>> extends Base {\n        -id: long\n        +total(): Money\n    }\n    class Line\n    class Line2\n"), "{out}");
    assert!(out.contains("    Order \"1\" *-- \"many\" Line : lines >\n    Order2 \"1\" *-- \"many\" Line2 : lines >\n"), "{out}");
    // Only one end copied: not copied. Notes stay with the original.
    assert_eq!(out.matches("--> Customer").count(), 1, "{out}");
    assert_eq!(out.matches("note right of").count(), 1, "{out}");
    assert!(out.contains("' @pos shop.Order2 10 20\n"), "{out}");
    let m = analyze(&out);
    assert!(
        m.element("shop.Order2")
            .unwrap()
            .extends
            .contains(&"shop.Base".to_string())
    );
    assert_eq!(m.element("shop.Order2").unwrap().members.len(), 2);
}

#[test]
fn duplicate_picks_the_first_free_name_and_points_clauses_at_copies() {
    let src = "@startuml\nclass Base\nclass Order2 extends Base\nclass Order3\n@enduml\n";
    let d = duplicate_elements(src, &ids(&["Order2", "Base"]), &BTreeMap::new()).unwrap();
    // `Order2` counts from `Order`; `Order3` is taken.
    assert_eq!(d.ids, ids(&["Order4", "Base2"]));
    let out = apply(src, &d.edits);
    assert!(
        out.contains("class Order2 extends Base\nclass Order4 extends Base2\n"),
        "{out}"
    );
}

#[test]
fn duplicate_refuses_notes_and_undeclared_elements() {
    let src = "@startuml\nnote \"hi\" as N1\nA --> B\n@enduml\n";
    assert!(duplicate_elements(src, &ids(&["N1"]), &BTreeMap::new()).is_err());
    assert!(duplicate_elements(src, &ids(&["A"]), &BTreeMap::new()).is_err());
}
