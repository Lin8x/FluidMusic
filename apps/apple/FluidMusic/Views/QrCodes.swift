import AVFoundation
import SwiftUI

// Showing and scanning the QR code that links a device. It holds the server's
// addresses, the one-time code and the server's key. Read on the device.

/// Whether what's in a QR code is a FluidMusic server's.
func isInvite(_ text: String) -> Bool { text.hasPrefix("fluidmusic://link?") }

/// `rows` of 1 (dark) and 0, as the server draws it, with the light border scanners need.
struct QrCode: View {
    let rows: [String]

    var body: some View {
        Canvas { g, size in
            let s = size.width / CGFloat(rows.count + 8)
            var dark = Path()
            for (y, row) in rows.enumerated() {
                for (x, c) in row.enumerated() where c == "1" {
                    dark.addRect(CGRect(x: CGFloat(x + 4) * s, y: CGFloat(y + 4) * s, width: s + 0.5, height: s + 0.5))
                }
            }
            g.fill(dark, with: .color(.black))
        }
        .aspectRatio(1, contentMode: .fit)
        .background(.white, in: RoundedRectangle(cornerRadius: 8))
        .frame(maxWidth: 260).frame(maxWidth: .infinity)
        .accessibilityElement().accessibilityLabel("QR code with the address and the code")
    }
}

/// The camera, until it sees a FluidMusic server's code.
struct QrScanner: View {
    let onFound: (String) -> Void
    @State private var allowed: Bool?
    @State private var other = false

    static var hasCamera: Bool { AVCaptureDevice.default(for: .video) != nil }

    var body: some View {
        VStack(spacing: 10) {
            if allowed == true {
                CameraView { text in
                    if isInvite(text) { onFound(text) } else { other = true }
                }
                .frame(maxWidth: 320).aspectRatio(1, contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 16))
                Text(other ? "That isn’t a FluidMusic code." : "Point the camera at the QR code on the other screen.").multilineTextAlignment(.center)
            } else if allowed == false {
                Text("To scan, allow the camera for FluidMusic in the Settings app.").multilineTextAlignment(.center)
            }
        }
        .task { allowed = await AVCaptureDevice.requestAccess(for: .video) }
    }
}

private struct CameraView: UIViewRepresentable {
    let onText: (String) -> Void

    func makeUIView(context: Context) -> Preview {
        let v = Preview()
        v.onText = onText
        v.start()
        return v
    }

    func updateUIView(_ v: Preview, context: Context) { v.onText = onText }
    static func dismantleUIView(_ v: Preview, coordinator: ()) { v.stop() }

    final class Preview: UIView, AVCaptureMetadataOutputObjectsDelegate {
        var onText: ((String) -> Void)?
        private let session = AVCaptureSession()
        /// Starting and stopping the camera takes a moment, so not on the main thread.
        private let queue = DispatchQueue(label: "fluidmusic.camera")
        private var last = ""

        override class var layerClass: AnyClass { AVCaptureVideoPreviewLayer.self }

        func start() {
            guard let layer = layer as? AVCaptureVideoPreviewLayer, let camera = AVCaptureDevice.default(for: .video),
                  let input = try? AVCaptureDeviceInput(device: camera), session.canAddInput(input) else { return }
            session.addInput(input)
            let out = AVCaptureMetadataOutput()
            guard session.canAddOutput(out) else { return }
            session.addOutput(out)
            out.setMetadataObjectsDelegate(self, queue: .main)
            out.metadataObjectTypes = [.qr]
            layer.session = session
            layer.videoGravity = .resizeAspectFill
            let session = session
            queue.async { session.startRunning() }
        }

        func stop() {
            onText = nil
            let session = session
            queue.async { session.stopRunning() }
        }

        func metadataOutput(_ output: AVCaptureMetadataOutput, didOutput objects: [AVMetadataObject], from connection: AVCaptureConnection) {
            guard let text = (objects.first as? AVMetadataMachineReadableCodeObject)?.stringValue, text != last else { return }
            last = text
            onText?(text)
        }
    }
}
