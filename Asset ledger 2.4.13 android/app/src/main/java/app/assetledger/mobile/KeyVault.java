package app.assetledger.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.util.Base64;
import android.security.keystore.KeyProperties;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

final class KeyVault {
    private static final String ALIAS = "asset-ledger-api-v1";
    private final SharedPreferences entries;

    KeyVault(Context context) {
        this.entries = context.getSharedPreferences("api-vault", 0);
    }

    private SecretKey getKey(boolean create) throws Exception {
        KeyStore keyStore = KeyStore.getInstance("AndroidKeyStore");
        keyStore.load(null);
        SecretKey secretKey = (SecretKey) keyStore.getKey(ALIAS, null);
        if (secretKey != null) {
            return secretKey;
        }
        if (!create) {
            throw new GeneralSecurityException("API configuration key is unavailable");
        }
        KeyGenerator keyGenerator = KeyGenerator.getInstance("AES", "AndroidKeyStore");
        keyGenerator.init(new KeyGenParameterSpec.Builder(ALIAS,
                KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes("GCM").setEncryptionPaddings("NoPadding").setKeySize(256).build());
        return keyGenerator.generateKey();
    }

    synchronized String get(String provider) throws Exception {
        String stored = this.entries.getString(provider, null);
        if (stored == null) {
            return null;
        }
        ByteBuffer buffer = ByteBuffer.wrap(Base64.decode(stored, Base64.NO_WRAP));
        int ivSize = buffer.get() & 255;
        if (ivSize != 12 || buffer.remaining() < ivSize + 16) {
            throw new GeneralSecurityException("Invalid encrypted API configuration");
        }
        byte[] iv = new byte[ivSize];
        buffer.get(iv);
        byte[] ciphertext = new byte[buffer.remaining()];
        buffer.get(ciphertext);
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.DECRYPT_MODE, getKey(false), new GCMParameterSpec(128, iv));
        cipher.updateAAD(provider.getBytes(StandardCharsets.UTF_8));
        return new String(cipher.doFinal(ciphertext), StandardCharsets.UTF_8);
    }

    boolean has(String provider) {
        return this.entries.contains(provider);
    }

    synchronized void put(String provider, String key) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        cipher.init(Cipher.ENCRYPT_MODE, getKey(true));
        cipher.updateAAD(provider.getBytes(StandardCharsets.UTF_8));
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(key.getBytes(StandardCharsets.UTF_8));
        ByteBuffer buffer = ByteBuffer.allocate(iv.length + 1 + ciphertext.length);
        buffer.put((byte) iv.length).put(iv).put(ciphertext);
        if (!this.entries.edit().putString(provider, Base64.encodeToString(buffer.array(), Base64.NO_WRAP)).commit()) {
            throw new GeneralSecurityException("Could not save API configuration");
        }
    }

    void remove(String str) {
        this.entries.edit().remove(str).apply();
    }
}
