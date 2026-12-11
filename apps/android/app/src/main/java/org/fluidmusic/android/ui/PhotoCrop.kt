package org.fluidmusic.android.ui

import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.detectTransformGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ZoomIn
import androidx.compose.material.icons.filled.ZoomOut
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import java.io.ByteArrayOutputStream
import kotlin.math.max
import kotlin.math.min

/** The crop editor's state: `zoom` 1 means the short side just fills the square; x, y is the image's top-left in it. */
data class PhotoCrop(val zoom: Float, val x: Float, val y: Float) {
    companion object {
        const val ZOOM_MAX = 5f

        fun scale(w: Int, h: Int, view: Float, zoom: Float) = view / min(w, h) * zoom

        fun clamp(w: Int, h: Int, view: Float, c: PhotoCrop): PhotoCrop {
            val z = c.zoom.coerceIn(1f, ZOOM_MAX)
            val s = scale(w, h, view, z)
            return PhotoCrop(z, c.x.coerceIn(view - w * s, 0f), c.y.coerceIn(view - h * s, 0f))
        }

        fun initial(w: Int, h: Int, view: Float): PhotoCrop {
            val s = scale(w, h, view, 1f)
            return PhotoCrop(1f, (view - w * s) / 2, (view - h * s) / 2)
        }
    }
}

/** Zooms while the point (fx, fy) in the square stays put. */
fun PhotoCrop.zoomAt(w: Int, h: Int, view: Float, zoom: Float, fx: Float = view / 2, fy: Float = view / 2): PhotoCrop {
    val z = zoom.coerceIn(1f, PhotoCrop.ZOOM_MAX)
    val k = PhotoCrop.scale(w, h, view, z) / PhotoCrop.scale(w, h, view, this.zoom)
    return PhotoCrop.clamp(w, h, view, PhotoCrop(z, fx - (fx - x) * k, fy - (fy - y) * k))
}

fun PhotoCrop.panBy(w: Int, h: Int, view: Float, dx: Float, dy: Float) = PhotoCrop.clamp(w, h, view, copy(x = x + dx, y = y + dy))

/** Opens a picked image for the crop editor, at most about 2048 px on its long side. */
fun loadPhoto(ctx: android.content.Context, uri: Uri): Bitmap? = runCatching {
    ImageDecoder.decodeBitmap(ImageDecoder.createSource(ctx.contentResolver, uri)) { d, info, _ ->
        d.setTargetSampleSize(max(1, max(info.size.width, info.size.height) / 2048))
        d.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
    }
}.getOrNull()

/** Draws the cropped square as the 256 px JPEG data URL that profiles store. */
fun cropToPhoto(bmp: Bitmap, view: Float, c: PhotoCrop): String {
    val s = PhotoCrop.scale(bmp.width, bmp.height, view, c.zoom)
    val sx = -c.x / s
    val sy = -c.y / s
    val side = view / s
    val out = Bitmap.createBitmap(256, 256, Bitmap.Config.ARGB_8888)
    android.graphics.Canvas(out).drawBitmap(
        bmp,
        android.graphics.Rect(sx.toInt(), sy.toInt(), (sx + side).toInt().coerceAtMost(bmp.width), (sy + side).toInt().coerceAtMost(bmp.height)),
        android.graphics.RectF(0f, 0f, 256f, 256f),
        android.graphics.Paint(android.graphics.Paint.FILTER_BITMAP_FLAG),
    )
    val bytes = ByteArrayOutputStream()
    out.compress(Bitmap.CompressFormat.JPEG, 85, bytes)
    return "data:image/jpeg;base64," + android.util.Base64.encodeToString(bytes.toByteArray(), android.util.Base64.NO_WRAP)
}

/** Full-screen crop editor in the system's style: close on the left, Done on the right, pinch and drag in the middle. */
@Composable
fun PhotoCropDialog(bmp: Bitmap, onDone: (String) -> Unit, onCancel: () -> Unit) {
    val image = remember(bmp) { bmp.asImageBitmap() }
    val w = bmp.width
    val h = bmp.height
    Dialog(onDismissRequest = onCancel, properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false)) {
        BackHandler(onBack = onCancel)
        BoxWithConstraints(Modifier.fillMaxSize().background(Color.Black)) {
            val density = LocalDensity.current
            val viewDp = min(maxWidth.value, maxHeight.value - 220f).coerceIn(200f, 520f).dp
            val view = with(density) { viewDp.toPx() }
            var crop by remember(view) { mutableStateOf(PhotoCrop.initial(w, h, view)) }
            val cur by rememberUpdatedState(crop)
            Column(Modifier.fillMaxSize().safeDrawingPadding(), horizontalAlignment = Alignment.CenterHorizontally) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = onCancel) { Icon(Icons.Filled.Close, "Cancel", tint = Color.White) }
                    T("Crop photo", 20.sp, FontWeight.SemiBold, Color.White, modifier = Modifier.weight(1f).padding(start = 8.dp))
                    TextButton(onClick = { onDone(cropToPhoto(bmp, view, cur)) }) { Text("Done", color = Color.White, fontWeight = FontWeight.Bold) }
                }
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center, horizontalAlignment = Alignment.CenterHorizontally) {
                    Canvas(
                        Modifier.size(viewDp)
                            .semantics { contentDescription = "Photo position. Drag to move it, pinch to zoom." }
                            .pointerInput(view) {
                                detectTransformGestures { centroid, pan, zoom, _ ->
                                    crop = cur.zoomAt(w, h, view, cur.zoom * zoom, centroid.x, centroid.y).panBy(w, h, view, pan.x, pan.y)
                                }
                            }
                            .pointerInput(view) { detectTapGestures(onDoubleTap = { crop = PhotoCrop.initial(w, h, view) }) },
                    ) {
                        val s = PhotoCrop.scale(w, h, view, crop.zoom)
                        drawImage(
                            image,
                            dstOffset = IntOffset(crop.x.toInt(), crop.y.toInt()),
                            dstSize = IntSize((w * s).toInt(), (h * s).toInt()),
                        )
                        // Dim everything outside the circle that becomes the avatar.
                        val ring = Path().apply {
                            fillType = PathFillType.EvenOdd
                            addRect(Rect(0f, 0f, size.width, size.height))
                            addOval(Rect(0f, 0f, size.width, size.height))
                        }
                        drawPath(ring, Color.Black.copy(alpha = .6f))
                        drawCircle(Color.White.copy(alpha = .85f), radius = size.minDimension / 2 - 1.dp.toPx(), center = Offset(size.width / 2, size.height / 2), style = Stroke(1.5.dp.toPx()))
                    }
                }
                Row(Modifier.widthIn(max = 420.dp).fillMaxWidth().padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { crop = crop.zoomAt(w, h, view, crop.zoom / 1.25f) }, enabled = crop.zoom > 1f) {
                        Icon(Icons.Filled.ZoomOut, "Zoom out", tint = Color.White)
                    }
                    Slider(
                        value = crop.zoom,
                        onValueChange = { crop = crop.zoomAt(w, h, view, it) },
                        valueRange = 1f..PhotoCrop.ZOOM_MAX,
                        modifier = Modifier.weight(1f).semantics { contentDescription = "Zoom" },
                        colors = SliderDefaults.colors(thumbColor = Color.White, activeTrackColor = Color.White, inactiveTrackColor = Color.White.copy(alpha = .3f)),
                    )
                    IconButton(onClick = { crop = crop.zoomAt(w, h, view, crop.zoom * 1.25f) }, enabled = crop.zoom < PhotoCrop.ZOOM_MAX) {
                        Icon(Icons.Filled.ZoomIn, "Zoom in", tint = Color.White)
                    }
                }
                Text("Drag to move · pinch to zoom", color = Color.White.copy(alpha = .6f), fontSize = 13.sp, modifier = Modifier.padding(bottom = 16.dp, top = 4.dp))
            }
        }
    }
}
