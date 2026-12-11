import SwiftUI
import UIKit

/// Where the photo sits in the crop square: `zoom` 1 means the short side just fills it,
/// and `x`, `y` is the image's top-left corner in the square.
struct PhotoCrop: Equatable {
    static let zoomMax: CGFloat = 5

    var zoom: CGFloat
    var x: CGFloat
    var y: CGFloat

    static func scale(_ img: CGSize, _ view: CGFloat, _ zoom: CGFloat) -> CGFloat {
        view / min(img.width, img.height) * zoom
    }

    static func initial(_ img: CGSize, _ view: CGFloat) -> PhotoCrop {
        let s = scale(img, view, 1)
        return PhotoCrop(zoom: 1, x: (view - img.width * s) / 2, y: (view - img.height * s) / 2)
    }

    /// Keeps the zoom in range and the square covered by the image.
    func clamped(_ img: CGSize, _ view: CGFloat) -> PhotoCrop {
        let z = min(max(zoom, 1), Self.zoomMax)
        let s = Self.scale(img, view, z)
        return PhotoCrop(zoom: z, x: min(0, max(view - img.width * s, x)), y: min(0, max(view - img.height * s, y)))
    }

    /// Zooms while the point `f` in the square stays put.
    func zoomed(to z: CGFloat, at f: CGPoint, _ img: CGSize, _ view: CGFloat) -> PhotoCrop {
        let z = min(max(z, 1), Self.zoomMax)
        let k = Self.scale(img, view, z) / Self.scale(img, view, zoom)
        return PhotoCrop(zoom: z, x: f.x - (f.x - x) * k, y: f.y - (f.y - y) * k).clamped(img, view)
    }

    func panned(_ dx: CGFloat, _ dy: CGFloat, _ img: CGSize, _ view: CGFloat) -> PhotoCrop {
        PhotoCrop(zoom: zoom, x: x + dx, y: y + dy).clamped(img, view)
    }

    /// The 256 px JPEG data URL that profiles store.
    func render(_ img: UIImage, _ view: CGFloat) -> String? {
        let k = 256 / view
        let s = Self.scale(img.size, view, zoom) * k
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let out = UIGraphicsImageRenderer(size: CGSize(width: 256, height: 256), format: format).image { _ in
            img.draw(in: CGRect(x: x * k, y: y * k, width: img.size.width * s, height: img.size.height * s))
        }
        guard let jpg = out.jpegData(compressionQuality: 0.85) else { return nil }
        return "data:image/jpeg;base64," + jpg.base64EncodedString()
    }
}

/// "Move and Scale", as in the system's own photo pickers: drag and pinch inside the circle,
/// Cancel and Choose along the bottom.
struct PhotoCropView: View {
    let image: UIImage
    let onDone: (String) -> Void
    let onCancel: () -> Void

    @State private var crop: PhotoCrop?
    @State private var start: PhotoCrop?
    @State private var lastDrag: CGSize = .zero

    var body: some View {
        GeometryReader { geo in
            let view = max(200, min(geo.size.width - 32, geo.size.height - 220, 520))
            let img = image.size
            let c = crop ?? PhotoCrop.initial(img, view)
            let s = PhotoCrop.scale(img, view, c.zoom)
            VStack(spacing: 18) {
                Text("Move and Scale").font(.headline).padding(.top, 12)
                Spacer(minLength: 0)
                ZStack(alignment: .topLeading) {
                    Image(uiImage: image)
                        .resizable()
                        .frame(width: img.width * s, height: img.height * s)
                        .offset(x: c.x, y: c.y)
                    // Dim everything outside the circle that becomes the avatar.
                    Rectangle().fill(.black.opacity(0.6))
                        .mask(Rectangle().overlay(Circle().blendMode(.destinationOut)).compositingGroup())
                        .allowsHitTesting(false)
                    Circle().stroke(.white.opacity(0.85), lineWidth: 1.5).allowsHitTesting(false)
                }
                .frame(width: view, height: view, alignment: .topLeading)
                .clipped()
                .contentShape(Rectangle())
                .gesture(
                    DragGesture(minimumDistance: 1)
                        .onChanged { g in
                            let cur = crop ?? PhotoCrop.initial(img, view)
                            crop = cur.panned(g.translation.width - lastDrag.width, g.translation.height - lastDrag.height, img, view)
                            lastDrag = g.translation
                        }
                        .onEnded { _ in lastDrag = .zero }
                        .simultaneously(with: MagnifyGesture()
                            .onChanged { g in
                                let base = start ?? (crop ?? PhotoCrop.initial(img, view))
                                if start == nil { start = base }
                                let anchor = CGPoint(x: g.startAnchor.x * view, y: g.startAnchor.y * view)
                                // Keep the drag's pan: zoom the current position around the pinch point.
                                let cur = crop ?? base
                                crop = cur.zoomed(to: base.zoom * g.magnification, at: anchor, img, view)
                            }
                            .onEnded { _ in start = nil })
                )
                .onTapGesture(count: 2) { withAnimation(.snappy) { crop = PhotoCrop.initial(img, view) } }
                .accessibilityElement()
                .accessibilityLabel("Photo position")
                .accessibilityHint("Drag to move it, pinch to zoom")
                .accessibilityAdjustableAction { dir in
                    let z = dir == .increment ? c.zoom * 1.25 : c.zoom / 1.25
                    crop = c.zoomed(to: z, at: CGPoint(x: view / 2, y: view / 2), img, view)
                }
                HStack(spacing: 12) {
                    Image(systemName: "minus.magnifyingglass").foregroundStyle(.white.opacity(0.7))
                    Slider(value: Binding(
                        get: { c.zoom },
                        set: { crop = c.zoomed(to: $0, at: CGPoint(x: view / 2, y: view / 2), img, view) }
                    ), in: 1...PhotoCrop.zoomMax)
                    .tint(.white)
                    .accessibilityLabel("Zoom")
                    Image(systemName: "plus.magnifyingglass").foregroundStyle(.white.opacity(0.7))
                }
                .frame(maxWidth: min(view, 420))
                Spacer(minLength: 0)
                HStack {
                    Button("Cancel", action: onCancel)
                    Spacer()
                    Button("Choose") {
                        if let url = c.render(image, view) { onDone(url) } else { onCancel() }
                    }
                    .bold()
                }
                .font(.body)
                .padding(.horizontal, 24)
                .padding(.bottom, 12)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        }
        .foregroundStyle(.white)
        .background(Color.black.ignoresSafeArea())
        .preferredColorScheme(.dark)
        .statusBarHidden()
    }
}
