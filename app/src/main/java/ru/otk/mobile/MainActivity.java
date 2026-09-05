package ru.otk.mobile;

import android.Manifest;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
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

import com.googlecode.tesseract.android.TessBaseAPI;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

public class MainActivity extends AppCompatActivity {
    private WebView webView;
    private ValueCallback<Uri[]> fileCallback;
    private Uri cameraUri;
    private final ExecutorService ocrExecutor = Executors.newSingleThreadExecutor();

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

    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_main);
        ensureTessData();
        webView = findViewById(R.id.webview);
        WebSettings ws = webView.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);
        ws.setAllowFileAccess(true);
        ws.setAllowContentAccess(true);
        webView.addJavascriptInterface(new OcrBridge(), "AndroidOCR");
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

    private void ensureTessData() {
        File tess = new File(getFilesDir(), "tessdata"); tess.mkdirs();
        copyAsset("tessdata/eng.traineddata", new File(tess, "eng.traineddata"));
        copyAsset("tessdata/rus.traineddata", new File(tess, "rus.traineddata"));
    }

    private void copyAsset(String asset, File dest) {
        if (dest.exists() && dest.length() > 100000) return;
        try (InputStream in=getAssets().open(asset); FileOutputStream out=new FileOutputStream(dest)) {
            byte[] buf=new byte[65536]; int n; while((n=in.read(buf))>0) out.write(buf,0,n);
        } catch (Exception e) { throw new RuntimeException("Не удалось подготовить OCR: "+asset,e); }
    }

    private Bitmap rotate(Bitmap src, float deg) {
        if (deg == 0) return src;
        Matrix m = new Matrix(); m.postRotate(deg);
        return Bitmap.createBitmap(src, 0, 0, src.getWidth(), src.getHeight(), m, true);
    }

    private Bitmap enlarge(Bitmap src, float factor) {
        return Bitmap.createScaledBitmap(src, Math.max(1, Math.round(src.getWidth()*factor)), Math.max(1, Math.round(src.getHeight()*factor)), true);
    }

    private String recognizePass(TessBaseAPI api, Bitmap bmp, int psm) {
        api.setPageSegMode(psm);
        api.setImage(bmp);
        String s = api.getUTF8Text();
        return s == null ? "" : s;
    }

    private int scoreText(String s) {
        if (s == null) return 0;
        String u = s.toUpperCase(Locale.ROOT);
        int score = Math.min(s.length(), 400);
        if (Pattern.compile("[0-9]{8,14}").matcher(u).find()) score += 250;
        if (u.contains("SAP")) score += 150;
        if (u.contains("HLP") || u.contains("HVLP")) score += 180;
        if (u.contains("NET") || u.contains("НЕТТО")) score += 220;
        if (u.contains("GROSS") || u.contains("БРУТТО")) score += 80;
        if (u.contains("VOL") || u.contains("ОБЪЕМ")) score += 80;
        if (u.contains("ПАРТ") || u.contains("BATCH")) score += 150;
        if (Pattern.compile("[0-3]?[0-9][./-][01]?[0-9][./-]20[0-9]{2}").matcher(u).find()) score += 180;
        return score;
    }

    private String focusedText(TessBaseAPI api, Bitmap src, float x0, float y0, float x1, float y1, int psm, float scale) {
        int x=Math.max(0,Math.min(src.getWidth()-1,Math.round(src.getWidth()*x0)));
        int y=Math.max(0,Math.min(src.getHeight()-1,Math.round(src.getHeight()*y0)));
        int r=Math.max(x+1,Math.min(src.getWidth(),Math.round(src.getWidth()*x1)));
        int b=Math.max(y+1,Math.min(src.getHeight(),Math.round(src.getHeight()*y1)));
        Bitmap crop=Bitmap.createBitmap(src,x,y,r-x,b-y);
        Bitmap work=scale>1.01f?enlarge(crop,scale):crop;
        String out=recognizePass(api,work,psm);
        if(work!=crop&&!work.isRecycled())work.recycle();
        if(!crop.isRecycled())crop.recycle();
        return out;
    }

    private String digitsPass(TessBaseAPI api, Bitmap src, float x0, float y0, float x1, float y1) {
        String out;
        try {
            api.setVariable(TessBaseAPI.VAR_CHAR_WHITELIST, "0123456789");
            out=focusedText(api,src,x0,y0,x1,y1,TessBaseAPI.PageSegMode.PSM_SPARSE_TEXT,1.7f);
        } finally {
            api.setVariable(TessBaseAPI.VAR_CHAR_WHITELIST, "");
        }
        return out;
    }

    private final class OcrBridge {
        @JavascriptInterface public void recognize(String id, String dataUrl, String labelType) {
            ocrExecutor.submit(() -> {
                boolean ok=false; String payload; TessBaseAPI api=null;
                try {
                    int comma=dataUrl.indexOf(',');
                    String b64=comma>=0?dataUrl.substring(comma+1):dataUrl;
                    byte[] bytes=Base64.decode(b64, Base64.DEFAULT);
                    Bitmap bmp=BitmapFactory.decodeByteArray(bytes,0,bytes.length);
                    if (bmp==null) throw new IllegalArgumentException("Не удалось декодировать изображение");
                    int max=Math.max(bmp.getWidth(),bmp.getHeight());
                    if(max>3000){
                        float k=3000f/max;
                        bmp=Bitmap.createScaledBitmap(bmp,Math.round(bmp.getWidth()*k),Math.round(bmp.getHeight()*k),true);
                    }
                    api=new TessBaseAPI();
                    if(!api.init(getFilesDir().getAbsolutePath(),"rus+eng")) throw new IllegalStateException("Tesseract не инициализирован");

                    Bitmap[] variants = new Bitmap[]{bmp, rotate(bmp,90), rotate(bmp,270)};
                    String best=""; Bitmap bestBmp=bmp; int bestScore=-1;
                    for(Bitmap v: variants){
                        String t = recognizePass(api,v,TessBaseAPI.PageSegMode.PSM_AUTO);
                        int sc = scoreText(t);
                        if(sc>bestScore){ bestScore=sc; best=t; bestBmp=v; }
                    }

                    String block = recognizePass(api,bestBmp,TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK);
                    int blockScore=scoreText(block);
                    if(blockScore>bestScore){ best=block; bestScore=blockScore; }

                    String titleFocus=focusedText(api,bestBmp,0.02f,0.10f,0.98f,0.42f,TessBaseAPI.PageSegMode.PSM_SPARSE_TEXT,1.45f);
                    String bottomFocus=focusedText(api,bestBmp,0.00f,0.68f,1.00f,1.00f,TessBaseAPI.PageSegMode.PSM_SPARSE_TEXT,1.55f);
                    String weightFocus=focusedText(api,bestBmp,0.42f,0.72f,0.90f,0.99f,TessBaseAPI.PageSegMode.PSM_SPARSE_TEXT,2.05f);
                    String weightLine=focusedText(api,bestBmp,0.38f,0.78f,0.92f,0.99f,TessBaseAPI.PageSegMode.PSM_SINGLE_BLOCK,2.2f);

                    String sapDigits="";
                    if("Паллетная".equals(labelType)){
                        sapDigits += digitsPass(api,bestBmp,0f,0f,1f,1f);
                        sapDigits += "\n"+digitsPass(api,bestBmp,0f,0f,1f,0.55f);
                        sapDigits += "\n"+digitsPass(api,bestBmp,0f,0.45f,1f,1f);
                        sapDigits += "\n"+digitsPass(api,bestBmp,0f,0f,0.55f,1f);
                        sapDigits += "\n"+digitsPass(api,bestBmp,0.45f,0f,1f,1f);
                    }

                    payload=best+
                            "\n--- TITLE FOCUS ---\n"+titleFocus+
                            "\n--- BOTTOM FOCUS ---\n"+bottomFocus+
                            "\n--- WEIGHT FOCUS ---\n"+weightFocus+
                            "\n--- WEIGHT LINE ---\n"+weightLine+
                            "\n--- SAP DIGITS ---\n"+sapDigits+
                            "\n--- OCR SCORE ---\n"+bestScore;
                    ok=true;
                    for(Bitmap v: variants) if(v!=bmp && v!=bestBmp && !v.isRecycled()) v.recycle();
                } catch(Exception e){ payload=e.getMessage()==null?e.toString():e.getMessage(); }
                finally { if(api!=null) api.recycle(); }
                final boolean fOk=ok; final String fPayload=payload;
                runOnUiThread(() -> webView.evaluateJavascript("window.onNativeOcrResult("+JSONObject.quote(id)+","+(fOk?"true":"false")+","+JSONObject.quote(fPayload)+")",null));
            });
        }
    }

    @Override public void onBackPressed() { if(webView!=null && webView.canGoBack()) webView.goBack(); else super.onBackPressed(); }
    @Override protected void onDestroy() { ocrExecutor.shutdownNow(); if(webView!=null) webView.destroy(); super.onDestroy(); }
}
