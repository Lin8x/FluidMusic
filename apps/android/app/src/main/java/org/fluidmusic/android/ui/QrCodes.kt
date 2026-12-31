package org.fluidmusic.android.ui

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.camera.core.CameraSelector
import androidx.camera.core.ImageAnalysis
import androidx.camera.core.ImageProxy
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.google.zxing.BinaryBitmap
import com.google.zxing.DecodeHintType
import com.google.zxing.PlanarYUVLuminanceSource
import com.google.zxing.ReaderException
import com.google.zxing.common.GlobalHistogramBinarizer
import com.google.zxing.common.HybridBinarizer
import com.google.zxing.qrcode.QRCodeReader
import java.util.concurrent.Executors
import org.fluidmusic.android.R

// Showing and scanning the QR code that links a device. It holds the server's
// addresses, the one-time code and the server's key. Read on the device.

/** Whether what's in a QR code is a FluidMusic server's. */
fun isInvite(text: String) = text.startsWith("fluidmusic://link?")

fun hasCamera(ctx: Context) = ctx.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY)

/** [rows] of 1 (dark) and 0, as the server draws it, with the light border scanners need. */
@Composable
fun QrCode(rows: List<String>) {
    val label = stringResource(R.string.link_qrLabel)
    Canvas(Modifier.widthIn(max = 260.dp).fillMaxWidth().aspectRatio(1f).background(Color.White, RoundedCornerShape(8.dp)).semantics { contentDescription = label }) {
        val n = rows.size + 8
        val s = size.width / n
        rows.forEachIndexed { y, row ->
            row.forEachIndexed { x, c ->
                if (c == '1') drawRect(Color.Black, Offset((x + 4) * s, (y + 4) * s), Size(s + .5f, s + .5f))
            }
        }
    }
}

/** The text of the QR code in a camera picture, given its brightness plane. */
fun readQr(luma: ByteArray, stride: Int, width: Int, height: Int): String? {
    val source = PlanarYUVLuminanceSource(luma, stride, height, 0, 0, width, height, false)
    // The first copes with shadows, the second with a sharp, even picture.
    for (b in listOf(HybridBinarizer(source), GlobalHistogramBinarizer(source))) try {
        return QRCodeReader().decode(BinaryBitmap(b), mapOf(DecodeHintType.TRY_HARDER to true)).text
    } catch (e: ReaderException) {
        continue
    }
    return null
}

private fun read(image: ImageProxy): String? {
    val p = image.planes[0]
    val b = ByteArray(p.rowStride * image.height)
    p.buffer.get(b, 0, minOf(p.buffer.remaining(), b.size))
    return readQr(b, p.rowStride, image.width, image.height)
}

/** The camera, until it sees a FluidMusic server's code. */
@Composable
fun QrScanner(onFound: (String) -> Unit) {
    val ctx = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val found by rememberUpdatedState(onFound)
    var allowed by remember { mutableStateOf<Boolean?>(if (ctx.checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) true else null) }
    var other by remember { mutableStateOf(false) }
    val ask = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { allowed = it }
    LaunchedEffect(Unit) { if (allowed == null) ask.launch(Manifest.permission.CAMERA) }
    if (allowed == false) Muted(stringResource(R.string.link_scanAllow), 14.sp, align = TextAlign.Center)
    if (allowed != true) return
    val camera = remember { LifecycleCameraController(ctx) }
    DisposableEffect(owner) {
        val worker = Executors.newSingleThreadExecutor()
        var done = false
        camera.cameraSelector = CameraSelector.DEFAULT_BACK_CAMERA
        camera.setEnabledUseCases(LifecycleCameraController.IMAGE_ANALYSIS)
        camera.imageAnalysisBackpressureStrategy = ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST
        camera.setImageAnalysisAnalyzer(worker) { image ->
            val text = image.use(::read)
            if (text != null) ctx.mainExecutor.execute {
                if (!isInvite(text)) other = true
                else if (!done) {
                    done = true
                    found(text)
                }
            }
        }
        // Tablets with only a front camera.
        camera.initializationFuture.addListener({
            if (!camera.hasCamera(CameraSelector.DEFAULT_BACK_CAMERA) && camera.hasCamera(CameraSelector.DEFAULT_FRONT_CAMERA)) {
                camera.cameraSelector = CameraSelector.DEFAULT_FRONT_CAMERA
            }
        }, ctx.mainExecutor)
        camera.bindToLifecycle(owner)
        onDispose {
            camera.unbind()
            worker.shutdown()
        }
    }
    AndroidView(
        { PreviewView(it).apply { controller = camera } },
        Modifier.padding(vertical = 8.dp).widthIn(max = 320.dp).fillMaxWidth().aspectRatio(1f).clip(RoundedCornerShape(16.dp)),
    )
    Muted(stringResource(if (other) R.string.link_scanOther else R.string.link_scanWhy), 14.sp, align = TextAlign.Center)
}
