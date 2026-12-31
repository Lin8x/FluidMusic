import SwiftUI

// The songs of an album, a playlist or Liked songs, with a search that stays
// in view while you scroll. The same as the desktop app's TrackList.

/// The places of the songs with these words in their name, artist or album.
func songsWith(_ list: [Track], _ words: String) -> [Int] {
    let want = searchWords(words)
    if want.isEmpty { return Array(list.indices) }
    return list.indices.filter { hasWords(want, list[$0].displayTitle, "\(list[$0].artist ?? "") \(list[$0].album ?? "")") }
}

struct SongRows<Row: View>: View {
    @Environment(\.pal) private var pal
    let list: [Track]
    @ViewBuilder let row: (Int) -> Row
    @State private var words = ""

    var body: some View {
        let shown = songsWith(list, words)
        LazyVStack(alignment: .leading, pinnedViews: [.sectionHeaders]) {
            Section {
                if shown.isEmpty, !list.isEmpty { Text("No songs match.").foregroundStyle(pal.muted) }
                ForEach(shown, id: \.self) { i in row(i) }
            } header: {
                // Only a longer list needs it.
                if list.count > 10 {
                    HStack(spacing: 8) {
                        Image(systemName: "magnifyingglass").foregroundStyle(pal.muted)
                        TextField("Find a song or artist", text: $words).textInputAutocapitalization(.never).autocorrectionDisabled()
                        if !words.isEmpty {
                            Button { words = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(pal.muted) }
                                .buttonStyle(.plain).accessibilityLabel("Clear search")
                        }
                    }
                    .padding(.horizontal, 14).frame(height: 40)
                    .background(pal.ctl, in: Capsule())
                    .padding(.vertical, 8)
                    .background(pal.bg)
                }
            }
        }
    }
}
