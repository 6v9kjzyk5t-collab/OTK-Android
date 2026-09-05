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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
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
        LinkedHashMap<String, List<JSONObject>> parties = new LinkedHashMap<>();
        for (int i = 0; i < rows.length(); i++) {
            JSONObject obj = rows.optJSONObject(i);
            if (obj == null) continue;
            String key = obj.optString("sap", "") + "|" + obj.optString("batch", "");
            List<JSONObject> list = parties.get(key);
            if (list == null) {
                list = new ArrayList<>();
                parties.put(key, list);
            }
            list.add(obj);
        }

        if (parties.isEmpty()) {
            List<JSONObject> empty = new ArrayList<>();
            parties.put("empty", empty);
        }

        List<String> sheetNames = new ArrayList<>();
        Set<String> usedSheetNames = new HashSet<>();
        for (Map.Entry<String, List<JSONObject>> entry : parties.entrySet()) {
            List<JSONObject> partyRows = entry.getValue();
            String batch = partyRows.isEmpty() ? "Партия" : partyRows.get(0).optString("batch", "Партия");
            if (batch == null || batch.trim().isEmpty()) batch = "Партия";
            sheetNames.add(uniqueSheetName(batch.trim(), usedSheetNames));
        }

        StringBuilder contentTypes = new StringBuilder();
        contentTypes.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        contentTypes.append("<Types xmlns=\"http://schemas.openxmlformats.org/package/2006/content-types\">");
        contentTypes.append("<Default Extension=\"rels\" ContentType=\"application/vnd.openxmlformats-package.relationships+xml\"/>");
        contentTypes.append("<Default Extension=\"xml\" ContentType=\"application/xml\"/>");
        contentTypes.append("<Override PartName=\"/xl/workbook.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml\"/>");
        for (int i = 0; i < sheetNames.size(); i++) {
            contentTypes.append("<Override PartName=\"/xl/worksheets/sheet").append(i + 1).append(".xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml\"/>");
        }
        contentTypes.append("<Override PartName=\"/xl/styles.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml\"/>");
        contentTypes.append("</Types>");

        String rels = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?><Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\"><Relationship Id=\"rId1\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument\" Target=\"xl/workbook.xml\"/></Relationships>";

        StringBuilder workbook = new StringBuilder();
        workbook.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        workbook.append("<workbook xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\" xmlns:r=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships\"><sheets>");
        for (int i = 0; i < sheetNames.size(); i++) {
            workbook.append("<sheet name=\"").append(xml(sheetNames.get(i))).append("\" sheetId=\"").append(i + 1).append("\" r:id=\"rId").append(i + 1).append("\"/>");
        }
        workbook.append("</sheets></workbook>");

        StringBuilder workbookRels = new StringBuilder();
        workbookRels.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        workbookRels.append("<Relationships xmlns=\"http://schemas.openxmlformats.org/package/2006/relationships\">");
        for (int i = 0; i < sheetNames.size(); i++) {
            workbookRels.append("<Relationship Id=\"rId").append(i + 1).append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet\" Target=\"worksheets/sheet").append(i + 1).append(".xml\"/>");
        }
        workbookRels.append("<Relationship Id=\"rId").append(sheetNames.size() + 1).append("\" Type=\"http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles\" Target=\"styles.xml\"/>");
        workbookRels.append("</Relationships>");

        String styles = "<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>"
                + "<styleSheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">"
                + "<fonts count=\"4\">"
                + "<font><sz val=\"11\"/><name val=\"Calibri\"/></font>"
                + "<font><b/><color rgb=\"FFFFFFFF\"/><sz val=\"14\"/><name val=\"Calibri\"/></font>"
                + "<font><b/><color rgb=\"FFFFFFFF\"/><sz val=\"11\"/><name val=\"Calibri\"/></font>"
                + "<font><b/><color rgb=\"FF203040\"/><sz val=\"11\"/><name val=\"Calibri\"/></font>"
                + "</fonts>"
                + "<fills count=\"7\">"
                + "<fill><patternFill patternType=\"none\"/></fill>"
                + "<fill><patternFill patternType=\"gray125\"/></fill>"
                + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FF0F3157\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFEAF1F8\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFE6F5EC\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFFDEAEA\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                + "<fill><patternFill patternType=\"solid\"><fgColor rgb=\"FFFFF3DC\"/><bgColor indexed=\"64\"/></patternFill></fill>"
                + "</fills>"
                + "<borders count=\"2\">"
                + "<border><left/><right/><top/><bottom/><diagonal/></border>"
                + "<border><left style=\"thin\"><color rgb=\"FFD9E0E8\"/></left><right style=\"thin\"><color rgb=\"FFD9E0E8\"/></right><top style=\"thin\"><color rgb=\"FFD9E0E8\"/></top><bottom style=\"thin\"><color rgb=\"FFD9E0E8\"/></bottom><diagonal/></border>"
                + "</borders>"
                + "<cellStyleXfs count=\"1\"><xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\"/></cellStyleXfs>"
                + "<cellXfs count=\"10\">"
                + "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"0\" xfId=\"0\"/>"
                + "<xf numFmtId=\"0\" fontId=\"1\" fillId=\"2\" borderId=\"0\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"3\" fillId=\"3\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment vertical=\"center\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"1\" xfId=\"0\" applyBorder=\"1\" applyAlignment=\"1\"><alignment vertical=\"center\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"2\" fillId=\"2\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"2\" fillId=\"2\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"0\" fillId=\"0\" borderId=\"1\" xfId=\"0\" applyBorder=\"1\" applyAlignment=\"1\"><alignment vertical=\"top\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"3\" fillId=\"4\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"3\" fillId=\"5\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\" wrapText=\"1\"/></xf>"
                + "<xf numFmtId=\"0\" fontId=\"3\" fillId=\"6\" borderId=\"1\" xfId=\"0\" applyFont=\"1\" applyFill=\"1\" applyBorder=\"1\" applyAlignment=\"1\"><alignment horizontal=\"center\" vertical=\"center\" wrapText=\"1\"/></xf>"
                + "</cellXfs>"
                + "<cellStyles count=\"1\"><cellStyle name=\"Normal\" xfId=\"0\" builtinId=\"0\"/></cellStyles>"
                + "</styleSheet>";

        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(baos)) {
            putZip(zip, "[Content_Types].xml", contentTypes.toString());
            putZip(zip, "_rels/.rels", rels);
            putZip(zip, "xl/workbook.xml", workbook.toString());
            putZip(zip, "xl/_rels/workbook.xml.rels", workbookRels.toString());
            putZip(zip, "xl/styles.xml", styles);

            int sheetIndex = 1;
            for (Map.Entry<String, List<JSONObject>> entry : parties.entrySet()) {
                putZip(zip, "xl/worksheets/sheet" + sheetIndex + ".xml", buildPartySheet(entry.getValue()));
                sheetIndex++;
            }
        }
        return baos.toByteArray();
    }

    private static String buildPartySheet(List<JSONObject> rows) {
        JSONObject first = rows.isEmpty() ? new JSONObject() : rows.get(0);
        String sap = first.optString("sap", "");
        String batch = first.optString("batch", "");
        String name = first.optString("name", "");
        String inspectionDate = first.optString("inspectionDate", "");
        String productionDate = first.optString("productionDate", "");
        String qty = first.optString("qty", "");
        String finalStatus = first.optString("finalStatus", "");
        String honestMark = first.optString("honestMark", "");

        StringBuilder sheet = new StringBuilder();
        List<String> merges = new ArrayList<>();
        sheet.append("<?xml version=\"1.0\" encoding=\"UTF-8\" standalone=\"yes\"?>");
        sheet.append("<worksheet xmlns=\"http://schemas.openxmlformats.org/spreadsheetml/2006/main\">");
        sheet.append("<sheetViews><sheetView workbookViewId=\"0\"><pane ySplit=\"5\" topLeftCell=\"A6\" activePane=\"bottomLeft\" state=\"frozen\"/></sheetView></sheetViews>");
        sheet.append("<cols>");
        double[] widths = {22, 22, 28, 28, 40, 24};
        for (int i = 0; i < widths.length; i++) {
            sheet.append("<col min=\"").append(i + 1).append("\" max=\"").append(i + 1).append("\" width=\"").append(widths[i]).append("\" customWidth=\"1\"/>");
        }
        sheet.append("</cols><sheetData>");

        merges.add("A1:F1");
        sheet.append("<row r=\"1\" ht=\"30\" customHeight=\"1\">");
        appendInlineCell(sheet, 0, 1, "ОТК • Партия " + batch, 1);
        sheet.append("</row>");

        sheet.append("<row r=\"2\">");
        appendInlineCell(sheet, 0, 2, "SAP", 2);
        appendInlineCell(sheet, 1, 2, sap, 3);
        appendInlineCell(sheet, 2, 2, "Партия", 2);
        appendInlineCell(sheet, 3, 2, batch, 3);
        appendInlineCell(sheet, 4, 2, "Дата осмотра", 2);
        appendInlineCell(sheet, 5, 2, inspectionDate, 3);
        sheet.append("</row>");

        merges.add("B3:F3");
        sheet.append("<row r=\"3\" ht=\"34\" customHeight=\"1\">");
        appendInlineCell(sheet, 0, 3, "Наименование", 2);
        appendInlineCell(sheet, 1, 3, name, 3);
        sheet.append("</row>");

        sheet.append("<row r=\"4\">");
        appendInlineCell(sheet, 0, 4, "Дата продукции", 2);
        appendInlineCell(sheet, 1, 4, productionDate, 3);
        appendInlineCell(sheet, 2, 4, "Количество", 2);
        appendInlineCell(sheet, 3, 4, qty, 3);
        appendInlineCell(sheet, 4, 4, "Итог партии", 2);
        appendInlineCell(sheet, 5, 4, finalStatus, statusStyle(finalStatus));
        sheet.append("</row>");

        merges.add("B5:F5");
        sheet.append("<row r=\"5\">");
        appendInlineCell(sheet, 0, 5, "Честный знак", 2);
        appendInlineCell(sheet, 1, 5, honestMark, "Требуется".equalsIgnoreCase(honestMark) ? 9 : 7);
        sheet.append("</row>");

        int row = 7;
        String[] labelTypes = {"Основная", "Дополнительная", "Паллетная"};
        for (String labelType : labelTypes) {
            List<JSONObject> labelRows = new ArrayList<>();
            for (JSONObject obj : rows) {
                if (labelType.equals(obj.optString("labelType", ""))) labelRows.add(obj);
            }
            if (labelRows.isEmpty()) continue;

            String labelOverall = labelOverall(labelRows);
            merges.add("A" + row + ":F" + row);
            sheet.append("<row r=\"").append(row).append("\" ht=\"24\" customHeight=\"1\">");
            appendInlineCell(sheet, 0, row, labelType + " • " + labelOverall, statusStyle(labelOverall));
            sheet.append("</row>");
            row++;

            sheet.append("<row r=\"").append(row).append("\" ht=\"28\" customHeight=\"1\">");
            String[] headers = {"Поле", "Результат", "Распознано", "Ожидалось", "Отклонение", "Время сканирования"};
            for (int c = 0; c < headers.length; c++) appendInlineCell(sheet, c, row, headers[c], 5);
            sheet.append("</row>");
            row++;

            for (JSONObject obj : labelRows) {
                String result = obj.optString("result", "");
                sheet.append("<row r=\"").append(row).append("\" ht=\"30\" customHeight=\"1\">");
                appendInlineCell(sheet, 0, row, obj.optString("field", ""), 6);
                appendInlineCell(sheet, 1, row, result, statusStyle(result));
                appendInlineCell(sheet, 2, row, obj.optString("actual", ""), 6);
                appendInlineCell(sheet, 3, row, obj.optString("expected", ""), 6);
                appendInlineCell(sheet, 4, row, obj.optString("deviation", ""), 6);
                appendInlineCell(sheet, 5, row, obj.optString("scanTime", ""), 6);
                sheet.append("</row>");
                row++;
            }
            row++;
        }

        sheet.append("</sheetData>");
        if (!merges.isEmpty()) {
            sheet.append("<mergeCells count=\"").append(merges.size()).append("\">");
            for (String merge : merges) sheet.append("<mergeCell ref=\"").append(merge).append("\"/>");
            sheet.append("</mergeCells>");
        }
        sheet.append("</worksheet>");
        return sheet.toString();
    }

    private static String labelOverall(List<JSONObject> rows) {
        boolean bad = false;
        boolean missing = false;
        for (JSONObject obj : rows) {
            String result = obj.optString("result", "");
            if ("НЕСООТВЕТСТВИЕ".equalsIgnoreCase(result)) bad = true;
            if ("НЕ РАСПОЗНАНО".equalsIgnoreCase(result) || "НУЖНА ПОВТОРНАЯ ПРОВЕРКА".equalsIgnoreCase(result)) missing = true;
        }
        if (bad) return "НЕСООТВЕТСТВИЕ";
        if (missing) return "НУЖНА ПОВТОРНАЯ ПРОВЕРКА";
        return "СООТВЕТСТВУЕТ";
    }

    private static int statusStyle(String status) {
        if (status == null) return 6;
        String s = status.toUpperCase();
        if (s.contains("НЕСООТВЕТ") || s.contains("ОТКЛОН")) return 8;
        if (s.contains("ПОВТОР") || s.contains("НЕ РАСПОЗН") || s.contains("НЕ ЗАВЕРШ")) return 9;
        if (s.contains("СООТВЕТ")) return 7;
        return 6;
    }

    private static String uniqueSheetName(String raw, Set<String> used) {
        StringBuilder cleanBuilder = new StringBuilder();
        for (int i = 0; i < raw.length(); i++) {
            char ch = raw.charAt(i);
            if (ch == '\\' || ch == '/' || ch == '?' || ch == '*' || ch == '[' || ch == ']' || ch == ':') cleanBuilder.append('_');
            else cleanBuilder.append(ch);
        }
        String base = cleanBuilder.toString().trim();
        if (base.isEmpty()) base = "Партия";
        if (base.length() > 31) base = base.substring(0, 31);

        String candidate = base;
        int n = 2;
        while (used.contains(candidate)) {
            String suffix = " (" + n + ")";
            int maxBase = Math.max(1, 31 - suffix.length());
            candidate = (base.length() > maxBase ? base.substring(0, maxBase) : base) + suffix;
            n++;
        }
        used.add(candidate);
        return candidate;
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
