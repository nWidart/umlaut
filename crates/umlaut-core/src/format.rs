//! Formatting a diagram's text: two spaces of indentation per nesting level, no trailing
//! whitespace, no runs of blank lines, no blank lines just inside `@startuml` and `@enduml`, one
//! newline at the end. Everything else on a line stays as written.

use rowan::{NodeOrToken, TextSize};

use crate::diagram::DiagramKind;
use crate::edit::{TextEdit, next_line};
use crate::parser::{line_end, skip_ws};
use crate::syntax::{SyntaxElement, SyntaxKind::*, SyntaxNode, SyntaxToken};

const INDENT: &str = "  ";

/// A line of the source: `start..end` is its text, without the line break; `next` is where the
/// next line starts.
struct Line {
    start: usize,
    end: usize,
    next: usize,
}

/// The edits that format `src`, sorted, one per line that changes.
pub fn format(src: &str) -> Vec<TextEdit> {
    let seq = crate::sequence::parser::parse(src);
    let root = match seq.kind {
        Some(DiagramKind::Sequence) => seq.syntax(),
        _ => crate::parse(src).syntax(),
    };
    let lines = lines(src);
    let line_of = |offset: usize| lines.partition_point(|l| l.start <= offset) - 1;
    let delete = |l: &Line| TextEdit {
        start: l.start as u32,
        end: l.next as u32,
        insert: String::new(),
    };
    let mut edits = Vec::new();
    // The first blank line after a statement: it stays if a statement other than `@enduml`
    // follows. Any other blank line goes.
    let mut blank: Option<&Line> = None;
    // Whether a blank line here would follow `@startuml` or the start of the text.
    let mut at_start = true;
    let mut last: Option<&Line> = None;
    for (i, l) in lines.iter().enumerate() {
        let at = skip_ws(src, l.start, l.end);
        let text = src[at..l.end].trim_end();
        let token = root
            .token_at_offset(TextSize::new(at as u32))
            .right_biased();
        // A line within a token that began on an earlier one (a block comment) stays as written.
        let verbatim = token.as_ref().is_some_and(|t| {
            usize::from(t.text_range().start()) < at && !t.text().trim().is_empty()
        });
        if text.is_empty() && !verbatim {
            if blank.is_none() && !at_start {
                blank = Some(l);
            } else {
                edits.push(delete(l));
            }
            continue;
        }
        if let Some(b) = blank.take() {
            if !verbatim && starts_with(text, "@end") {
                edits.push(delete(b));
            } else if b.end > b.start {
                edits.push(TextEdit {
                    start: b.start as u32,
                    end: b.end as u32,
                    insert: String::new(),
                });
            }
        }
        at_start = !verbatim && starts_with(text, "@start");
        last = Some(l);
        let (Some(token), false) = (token, verbatim) else {
            continue;
        };
        let new = INDENT.repeat(depth(&token, i, &line_of)) + text;
        if src[l.start..l.end] != new {
            edits.push(TextEdit {
                start: l.start as u32,
                end: l.end as u32,
                insert: new,
            });
        }
    }
    edits.extend(blank.map(delete));
    if let Some(l) = last
        && l.next == l.end
    {
        edits.push(TextEdit::insert(src.len(), "\n".into()));
    }
    // The first blank line of a run is settled after the ones that follow it.
    edits.sort_by_key(|e| e.start);
    edits
}

fn lines(src: &str) -> Vec<Line> {
    let mut out = Vec::new();
    let mut start = 0;
    while start < src.len() {
        let (end, next) = (line_end(src, start), next_line(src, start));
        out.push(Line { start, end, next });
        start = next;
    }
    out
}

fn starts_with(text: &str, prefix: &str) -> bool {
    text.get(..prefix.len())
        .is_some_and(|s| s.eq_ignore_ascii_case(prefix))
}

/// The nesting depth of the line `line` that `first` starts: the blocks around it (packages,
/// class bodies, notes, boxes, group sections, refs, blocks like `skinparam {` or `legend`) that
/// opened on an earlier line and do not close on this one.
fn depth(first: &SyntaxToken, line: usize, line_of: &impl Fn(usize) -> usize) -> usize {
    first
        .parent_ancestors()
        .filter(|n| {
            matches!(
                n.kind(),
                PACKAGE | BODY | NOTE | BOX | SECTION | REF | OTHER
            )
        })
        .filter(|n| {
            line_of(n.text_range().start().into()) < line && closer_line(n, line_of) != Some(line)
        })
        .count()
}

/// The line that closes a block: its last line but for whitespace and comments, when it holds
/// the block's own `}` or `end ...` (`end box`). `None` while the block is open.
fn closer_line(block: &SyntaxNode, line_of: &impl Fn(usize) -> usize) -> Option<usize> {
    let trivia = |c: &SyntaxElement| matches!(c, NodeOrToken::Token(t) if matches!(t.kind(), WHITESPACE | NEWLINE | COMMENT) || t.text().trim().is_empty());
    let line_at = |c: &SyntaxElement| line_of(c.text_range().start().into());
    let last = std::iter::successors(block.last_child_or_token(), |c| c.prev_sibling_or_token())
        .find(|c| !trivia(c))?;
    let line = line_at(&last);
    let closes = std::iter::successors(Some(last), |c| c.prev_sibling_or_token())
        .take_while(|c| line_at(c) == line)
        .filter_map(|c| c.into_token())
        .any(|t| {
            t.kind() == RBRACE
                || (t.kind() == WORD && (t.text() == "}" || starts_with(t.text(), "end")))
        });
    closes.then_some(line)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::edit::apply;

    fn fmt(src: &str) -> String {
        apply(src, &format(src))
    }

    #[test]
    fn indents_class_diagram_blocks_by_depth() {
        let src = "@startuml\npackage shop {\nclass Order {\n      + id : int\n    }\n note right of Order\n  hello\n      end note\n   }\n    class Lone\n@enduml\n";
        assert_eq!(
            fmt(src),
            "@startuml\npackage shop {\n  class Order {\n    + id : int\n  }\n  note right of Order\n    hello\n  end note\n}\nclass Lone\n@enduml\n"
        );
    }

    #[test]
    fn indents_sequence_boxes_groups_and_notes() {
        let src = "@startuml\nbox Shop\nparticipant A\nend box\nalt ok\nA -> A : hi\n    else no\nloop 3 times\nA -> A\nend\nend\nnote over A\nhi\nend note\n@enduml\n";
        assert_eq!(
            fmt(src),
            "@startuml\nbox Shop\n  participant A\nend box\nalt ok\n  A -> A : hi\nelse no\n  loop 3 times\n    A -> A\n  end\nend\nnote over A\n  hi\nend note\n@enduml\n"
        );
    }

    #[test]
    fn strips_trailing_whitespace_and_blank_runs() {
        let src = "\n@startuml\n\n\nclass A   \n\n\n\nclass B\t\n' note  \n\n@enduml";
        assert_eq!(fmt(src), "@startuml\nclass A\n\nclass B\n' note\n@enduml\n");
    }

    #[test]
    fn drops_blank_lines_at_the_end() {
        assert_eq!(
            fmt("@startuml\nclass A\n@enduml\n\n\n"),
            "@startuml\nclass A\n@enduml\n"
        );
        assert_eq!(
            fmt("@startuml\nclass A\n@enduml\n  "),
            "@startuml\nclass A\n@enduml\n"
        );
    }

    #[test]
    fn keeps_block_comments_and_line_breaks_as_written() {
        let src =
            "@startuml\r\npackage p {\r\n/' a\r\n     b  \r\n'/\r\nclass A  \r\n}\r\n@enduml\r\n";
        assert_eq!(
            fmt(src),
            "@startuml\r\npackage p {\r\n  /' a\r\n     b  \r\n'/\r\n  class A\r\n}\r\n@enduml\r\n"
        );
    }

    #[test]
    fn formatted_text_needs_no_edits() {
        for src in [
            include_str!("../../../fixtures/harbor.puml"),
            include_str!("../../../fixtures/sequence/checkout.puml"),
        ] {
            let once = fmt(src);
            assert!(format(&once).is_empty(), "not idempotent:\n{once}");
            let words = |s: &str| s.split_whitespace().map(str::to_string).collect::<Vec<_>>();
            assert_eq!(words(&once), words(src));
        }
    }
}
