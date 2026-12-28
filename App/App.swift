import SwiftUI
@main struct TapsApp: App { var body: some Scene { WindowGroup { Rows() } } }

struct Line: View {
    @Binding var got: String
    var shaped = false
    var text: AttributedString {
        var a = AttributedString("Artist Name"); a.link = URL(string: "x-artist:0")
        return a + AttributedString(" · FLAC")
    }
    var body: some View {
        let t = Text(text).tint(.gray).environment(\.openURL, OpenURLAction { _ in got = "artist"; return .handled })
            .font(.footnote).lineLimit(1)
        if shaped { t.contentShape(Rectangle()) } else { t }
    }
}

struct Rows: View {
    @State private var got = "none"
    func inner(_ n: String, shaped: Bool = false) -> some View {
        HStack(spacing: 12) {
            Color.blue.frame(width: 44, height: 44)
            VStack(alignment: .leading, spacing: 2) {
                Text("A Song Title Here").font(.body.weight(.semibold)).lineLimit(1).accessibilityIdentifier("title-\(n)")
                Line(got: $got, shaped: shaped).accessibilityIdentifier("artist-\(n)")
            }
            Spacer()
        }.contentShape(Rectangle())
    }
    var body: some View {
        VStack(spacing: 70) {
            Text(got).accessibilityIdentifier("got")
            Button("reset") { got = "none" }
            inner("row").onTapGesture { got = "song" }
            Button { got = "song" } label: { inner("button") }.buttonStyle(.plain)
            inner("shaped", shaped: true).onTapGesture { got = "song" }
        }.padding()
    }
}
