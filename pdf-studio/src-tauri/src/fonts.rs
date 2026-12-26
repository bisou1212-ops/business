use std::sync::OnceLock;

use fontdb::{Database, Style, Weight};
use tauri::ipc::Response;

static FONTS: OnceLock<Database> = OnceLock::new();

/// "Malgun Gothic,Bold", "MalgunGothicBold" and "malgungothic-bold" are the same font.
fn key(name: &str) -> String {
    let s: String = name
        .to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric())
        .collect();
    s.replace("psmt", "").replace("regular", "").trim_end_matches("mt").to_string()
}

fn find(db: &Database, name: &str) -> Option<fontdb::ID> {
    let wanted = key(name);
    if wanted.is_empty() {
        return None;
    }
    db.faces()
        .find(|f| {
            if key(&f.post_script_name) == wanted {
                return true;
            }
            let mut suffix = String::new();
            if f.weight >= Weight::SEMIBOLD {
                suffix.push_str("bold");
            }
            if f.style != Style::Normal {
                suffix.push_str("italic");
            }
            f.families.iter().any(|(family, _)| key(family) + &suffix == wanted)
        })
        .map(|f| f.id)
}

/// The installed font with this name: four bytes with its index in the file, then the file.
/// Empty when there is none.
#[tauri::command(async)]
pub fn find_font(name: String) -> Response {
    let db = FONTS.get_or_init(|| {
        let mut db = Database::new();
        db.load_system_fonts();
        db
    });
    let data = find(db, &name).and_then(|id| {
        db.with_face_data(id, |data, index| [&index.to_le_bytes()[..], data].concat())
    });
    Response::new(data.unwrap_or_default())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_compared_loosely() {
        assert_eq!(key("Malgun Gothic,Bold"), key("MalgunGothicBold"));
        assert_eq!(key("ArialMT"), key("Arial"));
        assert_eq!(key("Arial-BoldMT"), key("Arial Bold"));
        assert_eq!(key("TimesNewRomanPSMT"), key("Times New Roman"));
        assert_eq!(key("맑은 고딕"), key("맑은고딕"));
    }

    #[test]
    fn finds_by_style() {
        let mut db = Database::new();
        for f in ["NanumMyeongjo-Regular", "NanumMyeongjo-Bold"] {
            db.load_font_file(format!("../src/assets/fonts/{f}.ttf")).unwrap();
        }
        let name = |n: &str| find(&db, n).map(|id| db.face(id).unwrap().post_script_name.clone());
        assert_eq!(name("NanumMyeongjo,Bold").as_deref(), Some("NanumMyeongjoBold"));
        assert_eq!(name("나눔명조").as_deref(), Some("NanumMyeongjo"));
        assert_eq!(name("Unknown"), None);
    }
}
