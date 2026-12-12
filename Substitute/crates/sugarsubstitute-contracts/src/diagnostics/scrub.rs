// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 Artificial Sweetener and contributors
//! Remove what identifies the person from diagnostic text while keeping what explains a failure.
//!
//! A crash report is only useful when its messages, cause chains, operations and stack frames
//! survive. What it must not carry is who the person is or what lets someone act as them: their
//! profile folder and account name, credentials, and the login or query part of a web address.
//! Those are replaced in place by fixed placeholders; everything else is kept as written.

/// Placeholder for the person's own profile folder.
pub const USER_HOME: &str = "<user-home>";
/// Placeholder for an account name inside another user-profile path.
pub const USER: &str = "<user>";
/// Placeholder for a credential value, a web address's login or its query.
pub const REDACTED: &str = "<redacted>";

use super::DIAGNOSTIC_CREDENTIAL_WORDS;
/// Folders whose next path segment is an account name.
pub const PROFILE_ROOTS: [&str; 3] = ["\\users\\", "/users/", "/home/"];

/// Scrub diagnostic text for one person's machine.
#[derive(Clone, Debug, Default, Eq, PartialEq)]
pub struct Scrubber {
    /// The person's profile folder, lowercase with backslashes, without a trailing separator.
    home: Option<String>,
}
impl Scrubber {
    /// Scrub for the profile folder `home` (the process's `USERPROFILE`), when there is one.
    pub fn new(home: Option<&str>) -> Self {
        let home = home
            .map(|home| home.trim_end_matches(['\\', '/']).replace('/', "\\").to_ascii_lowercase())
            .filter(|home| home.len() > 3);
        Self { home }
    }
    /// The person's profile folder, lowercase with backslashes, when there is one.
    pub fn home(&self) -> Option<&str> {
        self.home.as_deref()
    }
    /// The person's account name: the last segment of their profile folder.
    pub fn account(&self) -> Option<&str> {
        self.home()?.rsplit('\\').next().filter(|name| !name.is_empty())
    }
    /// Return `text` with the profile folder, account names, credentials and web logins and
    /// queries replaced, keeping every other character.
    pub fn scrub(&self, text: &str) -> String {
        let text = self.replace_home(text);
        let text = replace_profile_names(&text);
        let text = replace_web_secrets(&text);
        replace_credentials(&text)
    }
    fn replace_home(&self, text: &str) -> String {
        let Some(home) = &self.home else { return text.to_owned() };
        let folded = fold(text);
        let mut out = String::with_capacity(text.len());
        let mut at = 0;
        while let Some(found) = folded[at..].find(home.as_str()) {
            let start = at + found;
            let end = start + home.len();
            out.push_str(&text[at..start]);
            out.push_str(USER_HOME);
            at = end;
        }
        out.push_str(&text[at..]);
        out
    }
}

/// Lowercase ASCII and turn `/` into `\`; byte positions stay the same.
fn fold(text: &str) -> String {
    text.chars().map(|ch| if ch == '/' { '\\' } else { ch.to_ascii_lowercase() }).collect()
}

/// `C:\Users\anna\…` → `C:\Users\<user>\…`, also with forward slashes and under `/home/`.
fn replace_profile_names(text: &str) -> String {
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    loop {
        let next = PROFILE_ROOTS
            .iter()
            .filter_map(|root| lower[at..].find(root).map(|found| (at + found, root.len())))
            .min();
        let Some((start, root)) = next else { break };
        let name_start = start + root;
        let name_end = text[name_start..]
            .find(['\\', '/', '"', '\'', ' ', ';', ','])
            .map_or(text.len(), |end| name_start + end);
        out.push_str(&text[at..name_start]);
        let name = &text[name_start..name_end];
        if name.is_empty() || name.eq_ignore_ascii_case("public") || name.starts_with('<') {
            out.push_str(name);
        } else {
            out.push_str(USER);
        }
        at = name_end;
    }
    out.push_str(&text[at..]);
    out
}

/// `https://user:pass@host/p?q=1` → `https://<redacted>@host/p?<redacted>`.
fn replace_web_secrets(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while let Some(found) = text[at..].find("://") {
        let host_start = at + found + 3;
        let end = text[host_start..]
            .find(|ch: char| ch.is_whitespace() || matches!(ch, '"' | '\'' | '<' | '>'))
            .map_or(text.len(), |end| host_start + end);
        let address = &text[host_start..end];
        out.push_str(&text[at..host_start]);
        let (login, rest) = match address.find('@') {
            Some(sign) if !address[..sign].contains('/') => (true, &address[sign + 1..]),
            _ => (false, address),
        };
        if login {
            out.push_str(REDACTED);
            out.push('@');
        }
        match rest.find('?') {
            Some(query) => {
                out.push_str(&rest[..=query]);
                out.push_str(REDACTED);
            }
            None => out.push_str(rest),
        }
        at = end;
    }
    out.push_str(&text[at..]);
    out
}

/// `token=abc`, `password: "x y"`, `Bearer abc` → the value replaced, the word kept.
pub(crate) fn replace_credentials(text: &str) -> String {
    // Debug-formatted tracing fields can contain escaped quoted keys and values.
    let normalized;
    let text = if text.contains("\\\"") {
        normalized = text.replace("\\\"", "\"");
        &normalized
    } else {
        text
    };
    let lower = text.to_ascii_lowercase();
    let mut out = String::with_capacity(text.len());
    let mut at = 0;
    while at < text.len() {
        let bearer = lower[at..]
            .match_indices("bearer")
            .find(|(pos, _)| text[at + pos + 6..].starts_with(char::is_whitespace))
            .map(|(pos, _)| (at + pos, 6, true));
        let word = DIAGNOSTIC_CREDENTIAL_WORDS
            .iter()
            .filter_map(|word| lower[at..].find(word).map(|found| (at + found, word.len(), false)))
            .min_by_key(|(start, len, _)| (*start, usize::MAX - len));
        let Some((start, len, is_bearer)) =
            [bearer, word].into_iter().flatten().min_by_key(|m| m.0)
        else {
            break;
        };
        let mut value = start + len;
        if !is_bearer {
            // Only a word followed by an assignment introduces a value: `token_count` does not.
            let gap =
                text[value..].find(|ch: char| !ch.is_whitespace() && !matches!(ch, '"' | '\''));
            let Some(sign) = gap.map(|gap| value + gap) else { break };
            if !matches!(text.as_bytes()[sign], b'=' | b':') {
                out.push_str(&text[at..value]);
                at = value;
                continue;
            }
            value = sign + 1;
        }
        let skip_space = |index: usize| text.len() - text[index..].trim_start().len();
        value = skip_space(value);
        let quote = text[value..].chars().next().filter(|ch| matches!(ch, '"' | '\'' | '\x60'));
        if quote.is_some() {
            value += 1;
        } else if !is_bearer {
            for scheme in ["bearer", "basic", "digest"] {
                if lower[value..]
                    .strip_prefix(scheme)
                    .is_some_and(|tail| tail.starts_with(char::is_whitespace))
                {
                    value = skip_space(value + scheme.len());
                    break;
                }
            }
        }
        let mut escaped = false;
        let end = text[value..]
            .find(|ch: char| {
                if let Some(quote) = quote {
                    let close = ch == quote && !escaped;
                    escaped = !escaped && ch == '\\';
                    close
                } else {
                    ch.is_whitespace() || matches!(ch, '&' | ';' | ',' | '"' | '\'')
                }
            })
            .map_or(text.len(), |end| value + end);
        out.push_str(&text[at..value]);
        if end > value {
            out.push_str(REDACTED);
        }
        at = end;
    }
    out.push_str(&text[at.min(text.len())..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scrub(text: &str) -> String {
        Scrubber::new(Some(r"C:\Users\Anna")).scrub(text)
    }

    /// The person's folder and account names go; the rest of the path, which locates the
    /// failure, stays.
    #[test]
    fn the_profile_folder_and_account_names_are_replaced_and_the_rest_of_the_path_kept() {
        assert_eq!(
            scrub(r"cannot open C:\Users\anna\AppData\Local\x.json: denied"),
            r"cannot open <user-home>\AppData\Local\x.json: denied"
        );
        assert_eq!(scrub("open c:/users/ANNA/file.txt"), "open <user-home>/file.txt");
        assert_eq!(
            scrub(r"D:\Users\bob\models\a.safetensors"),
            r"D:\Users\<user>\models\a.safetensors"
        );
        assert_eq!(scrub("/home/bob/x"), "/home/<user>/x");
        assert_eq!(scrub(r"C:\Users\Public\Documents"), r"C:\Users\Public\Documents");
        // Paths that name nobody are kept whole.
        assert_eq!(
            scrub(r"E:\ComfyUI\models\vae\x.safetensors missing"),
            r"E:\ComfyUI\models\vae\x.safetensors missing"
        );
    }

    /// Credential values go; the words that say what they were stay.
    #[test]
    fn credentials_are_replaced_and_their_names_kept() {
        assert_eq!(scrub("auth failed token=abc123 retry"), "auth failed token=<redacted> retry");
        assert_eq!(scrub("password: \"hunter 2\" rejected"), "password: \"<redacted>\" rejected");
        assert_eq!(
            scrub("Authorization: Bearer xyz.789 next"),
            "Authorization: Bearer <redacted> next"
        );
        assert_eq!(scrub("header Bearer xyz"), "header Bearer <redacted>");
        // A word that is not assigned a value is ordinary text.
        assert_eq!(scrub("token_count 12 tokens left"), "token_count 12 tokens left");
    }

    /// A web address keeps where it pointed, not who logged in or what it asked for.
    #[test]
    fn web_logins_and_queries_are_replaced() {
        assert_eq!(
            scrub("GET https://me:pw@example.com/api/x?key=1&y=2 failed"),
            "GET https://<redacted>@example.com/api/x?<redacted> failed"
        );
        assert_eq!(scrub("http://127.0.0.1:8188/prompt"), "http://127.0.0.1:8188/prompt");
    }

    /// Text with nothing personal is returned unchanged, including non-ASCII text.
    #[test]
    fn ordinary_text_is_unchanged() {
        for text in ["Workspace checkpoint rejected: Stale", "ファイルが見つかりません", ""]
        {
            assert_eq!(scrub(text), text);
        }
        assert_eq!(Scrubber::new(None).scrub(r"C:\Users\anna\x"), r"C:\Users\<user>\x");
    }
}
