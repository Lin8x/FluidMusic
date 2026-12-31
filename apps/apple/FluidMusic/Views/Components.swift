import SwiftUI

/// The active palette, as SwiftUI colours.
struct Pal {
    let p: Palette
    var accent: Color { Color(hex: p.accent) }
    var accentInk: Color { Color(hex: p.accentInk) }
    var bg: Color { Color(hex: p.bg) }
    var side: Color { Color(hex: p.side) }
    var card: Color { Color(hex: p.card) }
    var ctl: Color { Color(hex: p.ctl) }
    var bar: Color { Color(hex: p.bar) }
    var line: Color { Color(hex: p.line) }
    var line2: Color { Color(hex: p.line2) }
    var ink: Color { Color(hex: p.ink) }
    var ink2: Color { Color(hex: p.ink2) }
    var muted: Color { Color(hex: p.muted) }

    /// This palette in a cover's colours, for a page washed in them.
    func inCover(_ c: CoverLook) -> Pal {
        var q = p
        q.accent = c.accent
        q.accentInk = c.accentInk
        // The theme's greys are made for its own background; on the cover's colour they're mixed from it instead.
        q.ink2 = mix(p.ink, c.wash, 0.14)
        q.muted = mix(p.ink, c.wash, 0.26)
        q.ctl = mix(c.wash, p.ink, 0.14)
        q.line = mix(c.wash, p.ink, 0.12)
        q.line2 = mix(c.wash, p.ink, 0.24)
        return Pal(p: q)
    }
}

private struct PalKey: EnvironmentKey {
    static let defaultValue = Pal(p: palette("fluid", [:], light: false))
}

extension EnvironmentValues {
    var pal: Pal {
        get { self[PalKey.self] }
        set { self[PalKey.self] = newValue }
    }
}

struct CoverView: View {
    @Environment(AppModel.self) private var app
    let trackId: Int64?
    let seed: String
    var size: CGFloat? = nil
    var radius: CGFloat = 6
    var round = false
    /// A picture found online (server image id), instead of a song's cover.
    var picture: String? = nil

    private var hue: Double { Double(abs(seed.hashValue) % 360) / 360 }

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: round ? 1000 : radius)
        ZStack {
            LinearGradient(colors: [Color(hue: hue, saturation: 0.45, brightness: 0.55), Color(hue: (hue + 0.11).truncatingRemainder(dividingBy: 1), saturation: 0.5, brightness: 0.3)],
                           startPoint: .topLeading, endPoint: .bottomTrailing)
            Text(String(seed.prefix(1)).uppercased()).font(.title.bold()).foregroundStyle(.white.opacity(0.85))
            if let url = picture.flatMap({ app.api?.mediaImageURL($0) }) ?? trackId.flatMap({ app.api?.coverURL($0) }) {
                AsyncImage(url: url) { img in img.resizable().scaledToFill() } placeholder: { Color.clear }
            }
        }
        .frame(width: size, height: size)
        .aspectRatio(1, contentMode: .fit)
        .clipShape(shape)
        .accessibilityHidden(true)
    }
}

/// A lit 3D surface like the app icon: brighter at the top, a light upper edge, a soft shadow.
struct LitSurface<S: InsettableShape>: View {
    let color: Color
    let shape: S

    var body: some View {
        shape.fill(color)
            .overlay(shape.fill(LinearGradient(stops: [
                .init(color: .white.opacity(0.26), location: 0),
                .init(color: .clear, location: 0.55),
                .init(color: .black.opacity(0.16), location: 1),
            ], startPoint: .top, endPoint: .bottom)))
            .overlay(shape.strokeBorder(LinearGradient(colors: [.white.opacity(0.45), .clear], startPoint: .top, endPoint: .center), lineWidth: 1))
            .shadow(color: .black.opacity(0.25), radius: 1, y: 1)
    }
}

struct AvatarView: View {
    let name: String
    let color: String
    let photo: String?
    var size: CGFloat = 44

    private var initial: String {
        let first = name.trimmingCharacters(in: .whitespaces).prefix(1).uppercased()
        return first.isEmpty ? "?" : first
    }

    var body: some View {
        ZStack {
            LitSurface(color: Color(hex: color), shape: Circle())
            if let photo, photo.hasPrefix("data:image"), let data = Data(base64Encoded: String(photo.split(separator: ",").last ?? "")),
               let img = UIImage(data: data) {
                Image(uiImage: img).resizable().scaledToFill()
            } else {
                Text(initial).font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(.white)
            }
        }
        .frame(width: size, height: size)
        .clipShape(Circle())
        .accessibilityHidden(true)
    }
}

struct FMButton: View {
    @Environment(\.pal) private var pal
    let title: String
    var primary = false
    var danger = false
    var enabled = true
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Text(title).font(.subheadline.bold())
                .padding(.horizontal, 18).frame(height: 42)
                .background(primary ? pal.accent : pal.ctl, in: Capsule())
                .foregroundStyle(primary ? Color.white : danger ? Color(red: 1, green: 0.41, blue: 0.38) : pal.ink)
        }
        .buttonStyle(.plain)
        .disabled(!enabled)
        .opacity(enabled ? 1 : 0.4)
    }
}

struct Seg: View {
    @Environment(\.pal) private var pal
    let options: [String]
    @Binding var value: String

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options, id: \.self) { o in
                Button { value = o } label: {
                    Text(o).font(.footnote.weight(.semibold))
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .background(o == value ? pal.accent : .clear, in: RoundedRectangle(cornerRadius: 7))
                        .foregroundStyle(o == value ? Color.white : pal.ink2)
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(o == value ? .isSelected : [])
            }
        }
        .padding(3)
        .background(pal.ctl, in: RoundedRectangle(cornerRadius: 9))
    }
}

let PIN_MAX = 12
let PASSWORD_MAX = 64

/// PIN or password entry with the n / max counter (no digit-range hints).
struct SecretField: View {
    @Environment(\.pal) private var pal
    let kind: String
    @Binding var value: String
    var label: String? = nil
    var onSubmit: () -> Void = {}

    var body: some View {
        let max = kind == "pin" ? PIN_MAX : PASSWORD_MAX
        VStack(alignment: .trailing, spacing: 4) {
            SecureField(label ?? (kind == "pin" ? "PIN" : "Password"), text: $value)
                .keyboardType(kind == "pin" ? .numberPad : .default)
                .textContentType(.password)
                .multilineTextAlignment(.center)
                .font(.title3)
                .padding(.horizontal, 16).frame(height: 52)
                .background(pal.ctl, in: RoundedRectangle(cornerRadius: 12))
                .overlay(RoundedRectangle(cornerRadius: 12).stroke(pal.line2))
                .onSubmit(onSubmit)
                .onChange(of: value) { _, v in
                    var s = kind == "pin" ? String(v.filter { $0 >= "0" && $0 <= "9" }) : v
                    if s.unicodeScalars.count > max { s = String(String.UnicodeScalarView(s.unicodeScalars.prefix(max))) }
                    if s != v { value = s }
                }
            Text("\(value.unicodeScalars.count) / \(max)").font(.caption).foregroundStyle(pal.muted).monospacedDigit()
        }
        .frame(maxWidth: 320)
    }
}

struct KindSeg: View {
    @Binding var kind: String

    var body: some View {
        let label = Binding<String>(get: { kind == "pin" ? "PIN" : "Password" }, set: { kind = $0 == "PIN" ? "pin" : "password" })
        Seg(options: ["PIN", "Password"], value: label)
    }
}

func ruleText(_ code: String) -> String {
    switch code {
    case "password_length": return "Use at least 8 characters"
    case "pin_digits": return "A PIN uses numbers only"
    case "pin_length": return "Type a PIN first"
    default: return "That can't be used"
    }
}

struct LikeButton: View {
    @Environment(AppModel.self) private var app
    @Environment(\.pal) private var pal
    let track: Track

    var body: some View {
        if app.active?.preview != true && track.isLibrary {
            let liked = app.isLiked(track)
            Button { app.toggleLike(track) } label: {
                Image(systemName: liked ? "heart.fill" : "heart").foregroundStyle(liked ? Color(red: 1, green: 0.3, blue: 0.43) : pal.muted)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(liked ? "Remove \(track.displayTitle) from Liked songs" : "Like \(track.displayTitle)")
        }
    }
}

/// The three dots on a song, and the menu they open.
struct SongMenu: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(DiscoveryEngine.self) private var discovery
    @Environment(\.pal) private var pal
    let t: Track
    var onFix: (() -> Void)? = nil
    var onRemove: (() -> Void)? = nil
    @State private var deleting: DeleteAsk?
    @State private var hiding = false

    var body: some View {
        Menu {
            SaveMenuItems(track: t)
            Button("Play next") { player.playNext(t) }
            Button("Add to queue") { player.addToQueue(t) }
            Button("Mix from this song") {
                Task {
                    player.play(await discovery.songMix(t))
                    app.showToast("Playing a mix from \(t.displayTitle)")
                }
            }
            if app.active?.preview != true && t.isLibrary {
                ForEach(app.viewData.playlists) { p in
                    Button("Add to \(p.name)") { app.addToPlaylist(p.id, [t]); app.showToast("Added to \(p.name)") }
                }
                Button("New playlist with this song") { app.createPlaylist("New playlist", adding: [t]) }
            }
            ForEach(t.nameParts(known: app.knownArtists).compactMap(\.to), id: \.self) { a in
                Button { app.openArtist(a) } label: { Label("Go to \(plainName(a.name))", systemImage: "person") }
            }
            NavigationLink(value: t.isLibrary ? Dest.songInfo(t.id) : Dest.foundInfo(t)) { Label(t.isLibrary ? "Song info and edit details" : "Song info", systemImage: "info.circle") }
            if let onFix { Button("Wrong song? Choose another", action: onFix) }
            if let onRemove { Button("Remove from this playlist", role: .destructive, action: onRemove) }
            if app.canManage && t.isLibrary {
                Divider()
                Button("Hide from library…") { hiding = true }
                Button("Delete song…", role: .destructive) { deleting = .song(t) }
            }
        } label: {
            Image(systemName: "ellipsis").foregroundStyle(pal.muted).frame(width: 28, height: 28)
        }
        .accessibilityLabel("More for \(t.displayTitle)")
        .sheet(item: $deleting) { DeleteSongSheet(ask: $0) }
        .alert("Hide “\(t.displayTitle)”?", isPresented: $hiding) {
            Button("Cancel", role: .cancel) {}
            Button("Hide song") { app.removeFromLibrary(t) }
        } message: {
            Text("\(app.conn?.local == true ? "It leaves your library." : "It leaves the library for everyone who uses it.") The file isn't deleted, and you can put the song back at any time in Your Library › Hidden.")
        }
    }
}

struct TrackRow: View {
    @Environment(AppModel.self) private var app
    @Environment(Player.self) private var player
    @Environment(\.pal) private var pal
    let list: [Track]
    let i: Int
    var numbered = false
    /// Shows the song's cover next to its number too; a list without numbers always has them.
    var covers = false
    /// Shown after the artist, instead of the file's format.
    var detail: String? = nil
    /// What a tap does, when it isn't playing this list from here.
    var onPlay: (() -> Void)? = nil
    /// Chooses another song from YouTube for this one.
    var onFix: (() -> Void)? = nil
    var onRemove: (() -> Void)? = nil

    var body: some View {
        let t = list[i]
        let cur = player.current?.id == t.id
        HStack(spacing: 12) {
            if numbered {
                Text(cur && player.playing ? "▶︎" : "\(t.track_no ?? i + 1)").foregroundStyle(cur ? pal.accentInk : pal.muted).frame(width: 28)
            }
            if covers || !numbered { TrackCoverView(t: t, size: 44) }
            VStack(alignment: .leading, spacing: 2) {
                Text(t.displayTitle).font(.body.weight(.semibold)).foregroundStyle(cur ? pal.accentInk : pal.ink).lineLimit(1)
                SongLine(instrumental: t.instrumental) {
                    ArtistLine(parts: t.nameParts(known: app.knownArtists), rest: " · \(detail ?? trackFormat(t))", color: pal.muted).font(.footnote).lineLimit(1)
                }
                // Being kept on this device, or waiting its turn.
                if let part = app.downloads.part(t) { ProgressLine(part: part, label: "Downloading \(t.displayTitle)") }
            }
            Spacer()
            Text(formatTime(t.duration_ms / 1000)).font(.footnote).foregroundStyle(pal.muted).monospacedDigit()
            LikeButton(track: t)
            SaveIcon(track: t)
            SongMenu(t: t, onFix: onFix, onRemove: onRemove)
        }
        .contentShape(Rectangle())
        .onTapGesture { if let onPlay { onPlay() } else { player.play(list, start: i) } }
        .accessibilityAddTraits(.isButton)
    }
}
