package ru.otk.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Bundle;
import android.provider.MediaStore;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;
    private PaddleOcrEngine paddleOcr;
    private byte[] pendingXlsx;
    private String pendingXlsxName;

    private final ActivityResultLauncher<Intent> chooserLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> {
                if (fileCallback == null) return;
                Uri[] out = null;
                if (result.getResultCode() == Activity.RESULT_OK) {
                    Intent data = result.getData();
                    if (data == null || data.getData() == null) {
                        if (cameraUri != null) out = new Uri[]{cameraUri};
                    } else out = new Uri[]{data.getData()};
                }
                fileCallback.onReceiveValue(out);
                fileCallback = null;
            });

    private final ActivityResultLauncher<Intent> saveXlsxLauncher = registerForActivityResult(
            new ActivityResultContracts.StartActivityForResult(), result -> {
                if (pendingXlsx == null) return;
                if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null && result.getData().getData() != null) {
                    try (OutputStream out = getContentResolver().openOutputStream(result.getData().getData())) {
                        if (out == null) throw new Exception("Не удалось открыть выбранный файл");
                        out.write(pendingXlsx);
                        out.flush();
                        notifyExport(true, "Excel сохранён: " + pendingXlsxName);
                    } catch (Throwable e) {
                        notifyExport(false, e.getMessage() == null ? e.toString() : e.getMessage());
                    }
                } else {
                    notifyExport(false, "Сохранение отменено");
                }
                pendingXlsx = null;
                pendingXlsxName = null;
            });

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        paddleOcr = new PaddleOcrEngine(this);
        webView = findViewById(R.id.webview);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        webView.addJavascriptInterface(new OcrBridge(), "AndroidOCR");
        webView.addJavascriptInterface(new ExportBridge(), "AndroidExport");

        WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .addPathHandler("/assets/", new WebViewAssetLoader.AssetsPathHandler(this)).build();
        webView.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                launchImageChooser();
                return true;
            }
        });
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED)
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 100);
        webView.loadUrl("https://appassets.androidplatform.net/assets/index.html");
    }

    private void launchImageChooser() {
        Intent gallery = new Intent(Intent.ACTION_GET_CONTENT);
        gallery.addCategory(Intent.CATEGORY_OPENABLE);
        gallery.setType("image/*");
        Intent camera = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
        File dir = new File(getCacheDir(), "camera"); dir.mkdirs();
        File photo = new File(dir, "label_" + System.currentTimeMillis() + ".jpg");
        cameraUri = FileProvider.getUriForFile(this, getPackageName()+".fileprovider", photo);
        camera.putExtra(MediaStore.EXTRA_OUTPUT, cameraUri);
        camera.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        Intent chooser = Intent.createChooser(gallery, "Фото этикетки");
        chooser.putExtra(Intent.EXTRA_INITIAL_INTENTS, new Intent[]{camera});
        try { chooserLauncher.launch(chooser); }
        catch (ActivityNotFoundException e) { fileCallback.onReceiveValue(null); fileCallback=null; }
    }

    private final class OcrBridge {
        @JavascriptInterface public void recognize(String id, String dataUrl, String labelType) {
            try {
                int comma=dataUrl.indexOf(',');
                String b64=comma>=0?dataUrl.substring(comma+1):dataUrl;
                byte[] bytes=Base64.decode(b64, Base64.DEFAULT);
                paddleOcr.recognize(bytes, new PaddleOcrEngine.Callback() {
                    @Override public void onResult(boolean ok, String payload) {
                        runOnUiThread(() -> {
                            String js="window.onNativeOcrResult("+JSONObject.quote(id)+","+(ok?"true":"false")+","+JSONObject.quote(payload)+")";
                            webView.evaluateJavascript(js,null);
                        });
                    }
                });
            } catch (Throwable e) {
                String msg=e.getMessage()==null?e.toString():e.getMessage();
                runOnUiThread(() -> webView.evaluateJavascript("window.onNativeOcrResult("+JSONObject.quote(id)+",false,"+JSONObject.quote(msg)+")",null));
            }
        }
    }

    private final class ExportBridge {
        @JavascriptInterface public void exportHistoryXlsx(String day, String jsonRows) {
            new Thread(() -> {
                try {
                    byte[] bytes = buildXlsx(new JSONArray(jsonRows));
                    String safeDay = day == null ? "date" : day.replace('.', '-').replace('/', '-');
                    pendingXlsx = bytes;
                    pendingXlsxName = "OTK_" + safeDay + ".xlsx";
                    Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    intent.addCategory(Intent.CATEGORY_OPENABLE);
                    intent.setType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
                    intent.putExtra(Intent.EXTRA_TITLE, pendingXlsxName);
                    runOnUiThread(() -> saveXlsxLauncher.launch(intent));
                } catch (Throwable e) {
                    notifyExport(false, e.getMessage() == null ? e.toString() : e.getMessage());
                }
            }).start();
        }
    }

    private void notifyExport(boolean ok, String message) {
        runOnUiThread(() -> {
            if (webView == null) return;
            String js = "window.onNativeExportResult(" + (ok ? "true" : "false") + "," + JSONObject.quote(message == null ? "" : message) + ")";
            webView.evaluateJavascript(js, null);
        });
    }

    private static byte[] buildXlsx(JSONArray rows) throws Exception {
        String[] headers = {"Дата осмотра","SAP","Партия","Наименование","Дата продукции","Количество","Итог партии","Честный знак","Тип этикетки","Время сканирования","Поле","Результат","Распознано","Ожидалось","Отклонение"};
        String[] keys = {"inspectionDate","sap","batch","name","productionDate","qty","finalStatus","honestMark","labelType","scanTime","field","result","actual","expected","deviation"};

        StringBuilder sheet = new StringBuilder();
        sheet.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        sheet.append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">");
        sheet.append("<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"1\" topLeftCell=\"A2\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>");
        sheet.append("<cols>");
        double[] widths = {14,15,18,42,15,12,19,16,18,20,18,20,24,24,36};
        for (int i=0;i<widths.length;i++) sheet.append("<col min=\"").append(i+1).append("\" max=\"").append(i+1).append("\" width=\"").append(widths[i]).append("\" customWidth=\"1\"/>");
        sheet.append("</cols><sheetData>");

        sheet.append("<row r=\"1\" ht=\"28\" customHeight=\"1\">");
        for (int c=0;c<headers.length;c++) appendInlineCell(sheet, c, 1, headers[c], 1);
        sheet.append("</row>");

        for (int r=0;r<rows.length();r++) {
            JSONObject obj = rows.optJSONObject(r);
            int excelRow = r + 2;
            sheet.append("<row r=\"").append(excelRow).append("\">");
            for (int c=0;c<keys.length;c++) {
                String value = obj == null ? "" : obj.optString(keys[c], "");
                appendInlineCell(sheet, c, excelRow, value, 2);
            }
            sheet.append("</row>");
        }
        int lastRow = Math.max(1, rows.length()+1);
        sheet.append("</sheetData><autoFilter ref=\"A1:O").append(lastRow).append("\"/>");
        sheet.append("</worksheet>");

        String contentTypes = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\"><Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/><Default Extension=\"xml\" ContentType=\"application/xml\"/><Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/><Override PartName=\"/xl/worksheets/sheet1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/><Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/></Types>";
        String rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>";
        String workbook = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets><sheet name=\"История ОТК\" sheetId=\"1\" r:id=\"rId1\"/></sheets></workbook>";
        String workbookRels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet1.xml\"/><Relationship Id=\"rId2\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/></Relationships>";
        String styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\"><fonts count=\"2\"><font><sz val=\"11\"/><name val=\"Calibri\"/></font><font><b/><color rgb=\"FFFFFFFF\"/><sz val=\"11\"/><name val=\"Calibri\"/></font></fonts><fills count=\"3\"><fill><patternFill patternType=\"none\"/></fill><fill><patternFill patternType=\"gray125\"/></fill><fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF0F3157\"/><bgColor indexed=\"64\"/></patternFill></fill></fills><borders count=\"1\"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs><cellXfs count=\"3\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/><xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\" wrapText=\"1\"/></xf><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\" applyAlignment=\"1\"><alignment vertical=\"top\" wrapText=\"1\"/></xf></cellXfs><cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles></styleSheet>";

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(baos)) {
            putZip(zip, "[Content_Types].xml", contentTypes);
            putZip(zip, "_rels/.rels", rels);
            putZip(zip, "xl/workbook.xml", workbook);
            putZip(zip, "xl/_rels/workbook.xml.rels", workbookRels);
            putZip(zip, "xl/styles.xml", styles);
            putZip(zip, "xl/worksheets/sheet1.xml", sheet.toString());
        }
        return baos.toByteArray();
    }

    private static void appendInlineCell(StringBuilder sheet, int col, int row, String value, int style) {
        sheet.append("<c r=\"").append(excelCol(col)).append(row).append("\" t=\"inlineStr\" s=\"").append(style).append("\"><is><t xml:space=\"preserve\">").append(xml(value)).append("</t></is></c>");
    }

    private static String excelCol(int index) {
        StringBuilder s = new StringBuilder();
        int n = index + 1;
        while (n > 0) {
            int rem = (n - 1) % 26;
            s.insert(0, (char)('A' + rem));
            n = (n - 1) / 26;
        }
        return s.toString();
    }

    private static String xml(String s) {
        if (s == null) return "";
        StringBuilder out = new StringBuilder();
        for (int i=0;i<s.length();i++) {
            char ch=s.charAt(i);
            if (ch=='&') out.append("&amp;");
            else if (ch=='<') out.append("&lt;");
            else if (ch=='>') out.append("&gt;");
            else if (ch=='\"') out.append("&quot;");
            else if (ch=='\'') out.append("&apos;");
            else if (ch>=0x20 || ch=='\n' || ch=='\r' || ch=='\t') out.append(ch);
        }
        return out.toString();
    }

    private static void putZip(ZipOutputStream zip, String name, String content) throws Exception {
        ZipEntry entry = new ZipEntry(name);
        zip.putNextEntry(entry);
        zip.write(content.getBytes(StandardCharsets.UTF_8));
        zip.closeEntry();
    }

    @Override public void onBackPressed() { if(webView!=null && webView.canGoBack()) webView.goBack(); else super.onBackPressed(); }
    @Override protected void onDestroy() { if(paddleOcr!=null)paddleOcr.close(); if(webView!=null)webView.destroy(); super.onDestroy(); }
}
