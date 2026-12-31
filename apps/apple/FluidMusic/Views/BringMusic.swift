import SwiftUI

// "Bring my music": the one place where a new user brings over what they have
// in Spotify, YouTube Music and other apps. An empty Home has it as the main
// button; a Home with songs shows a card until it's used or closed.

/// Opens what imports from other music apps, over the current screen.
struct BringMusicSheet: View {
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            BringView { dismiss() }
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
    }
}

struct BringMusicCard: View {
    @Environment(\.pal) private var pal
    @AppStorage("fm.bringHidden") private var hidden = false
    @State private var open = false

    var body: some View {
        // The sheet closes before the card goes, so it isn't cut short.
        if !hidden {
            VStack(alignment: .leading, spacing: 10) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Have music in another app?").font(.headline)
                        Text("Bring it over from Spotify, YouTube Music and more.").font(.subheadline).foregroundStyle(pal.muted)
                    }
                    Spacer(minLength: 8)
                    Button { hidden = true } label: { Image(systemName: "xmark").frame(width: 44, height: 44).contentShape(Rectangle()) }
                        .buttonStyle(.plain).foregroundStyle(pal.muted).accessibilityLabel("Hide this")
                }
                FMButton(title: "Bring my music", primary: true) { open = true }
            }
            .padding(16)
            .background(pal.card, in: RoundedRectangle(cornerRadius: 18))
            .sheet(isPresented: $open, onDismiss: { hidden = true }) { BringMusicSheet() }
        }
    }
}
