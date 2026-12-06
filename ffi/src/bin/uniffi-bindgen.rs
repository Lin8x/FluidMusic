//! Generates the Kotlin and Swift bindings:
//! `cargo run -p fluidmusic-ffi --bin uniffi-bindgen -- generate --library <lib> --language kotlin --out-dir <dir>`
fn main() {
    uniffi::uniffi_bindgen_main()
}
