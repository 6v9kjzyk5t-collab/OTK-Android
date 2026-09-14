package ru.otk.mobile

import android.content.Context
import android.graphics.BitmapFactory
import android.os.Build
import android.system.Os
import android.system.OsConstants
import com.paddle.ocr.EngineConfig
import com.paddle.ocr.PaddleOCR
import com.paddle.ocr.PaddleOCRConfig
import com.paddle.ocr.util.OpenCVUtils
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import org.json.JSONArray
import org.json.JSONObject

class PaddleOcrEngine(private val context: Context) {
    interface Callback { fun onResult(ok: Boolean, payload: String) }

    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val engineMutex = Mutex()
    @Volatile private var ocr: PaddleOCR? = null

    init {
        // Загружаем OpenCV и модели заранее в фоне, чтобы первый скан не тратил
        // время на инициализацию движка после выбора фотографии.
        scope.launch {
            try { engine() } catch (_: Throwable) { }
        }
    }

    private fun runtimeInfo(): String {
        val abis = Build.SUPPORTED_ABIS?.joinToString(",") ?: "unknown"
        val pageSize = try { Os.sysconf(OsConstants._SC_PAGESIZE) } catch (_: Throwable) { -1L }
        return "ABI=$abis; pageSize=$pageSize; Android=${Build.VERSION.SDK_INT}"
    }

    private suspend fun engine(): PaddleOCR {
        ocr?.let { return it }
        return engineMutex.withLock {
            ocr?.let { return@withLock it }
            if (!OpenCVUtils.init(context)) {
                throw IllegalStateException("OpenCV не инициализирован (${runtimeInfo()})")
            }
            val created = PaddleOCR.create(
                context,
                PaddleOCRConfig(
                    detLimitSideLen = 736,
                    detLimitType = "min",
                    detMaxSideLimit = 3000,
                    detThresh = 0.25f,
                    detBoxThresh = 0.45f,
                    recScoreThresh = 0.15f,
                    // Результат распознавания не меняется, но несколько строк
                    // обрабатываются одним пакетом вместо строго по одной.
                    recBatchSize = 4
                ),
                EngineConfig(numThreads = 4),
                "models/det/inference.onnx",
                "models/rec/inference.onnx",
                "models/rec/inference.yml"
            )
            ocr = created
            created
        }
    }

    fun recognize(bytes: ByteArray, callback: Callback) {
        scope.launch {
            try {
                val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
                BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
                val width = opts.outWidth.coerceAtLeast(1)
                val height = opts.outHeight.coerceAtLeast(1)
                val result = engine().recognize(bytes)
                val items = JSONArray()
                result.results.forEach { item ->
                    val xs = item.box.points.map { it.x }
                    val ys = item.box.points.map { it.y }
                    items.put(JSONObject().apply {
                        put("text", item.text)
                        put("confidence", item.confidence.toDouble())
                        put("x0", (xs.minOrNull() ?: 0f) / width)
                        put("y0", (ys.minOrNull() ?: 0f) / height)
                        put("x1", (xs.maxOrNull() ?: 0f) / width)
                        put("y1", (ys.maxOrNull() ?: 0f) / height)
                    })
                }
                callback.onResult(true, JSONObject().apply {
                    put("engine", "PaddleOCR-cyrillic-v5")
                    put("width", width)
                    put("height", height)
                    put("totalMs", result.totalTimeMs)
                    put("items", items)
                }.toString())
            } catch (e: Throwable) {
                val message = (e.message ?: e.toString()) + " | " + runtimeInfo()
                callback.onResult(false, message)
            }
        }
    }

    fun close() {
        val old = ocr
        scope.launch { try { old?.release() } catch (_: Throwable) {} }
        scope.cancel()
    }
}
