PITLAB GROQ AI UPDATE

Bu paket, mevcut GitHub repository'sindeki dosyaların yerine kopyalanacak güncellemeleri içerir.

Değiştirilecek dosyalar:
1. backend/server.js  -> GitHub projesindeki backend/server.js dosyasının tamamını değiştir.
2. app.js             -> GitHub projesinin kökündeki app.js dosyasını değiştir.
3. styles.css         -> GitHub projesinin kökündeki styles.css dosyasını değiştir.
4. config.js          -> GitHub projesinin kökündeki config.js dosyasını değiştir.
5. .env.example       -> İstersen örnek yapılandırma dosyasını da güncelle.

Render Environment ayarları:
GROQ_API_KEY = kendi Groq API anahtarın (mevcut anahtarını değiştirme)
GROQ_MODEL = openai/gpt-oss-120b
ALLOWED_ORIGINS = https://egelanso.github.io

API anahtarını GitHub'a, config.js dosyasına veya başka bir frontend dosyasına yazma.
Gerçek backend/.env dosyasını GitHub'a yükleme.

Değişiklikleri GitHub Desktop üzerinden Commit to main ve Push origin yap. Render backend repository'den otomatik deploy olur; otomatik başlamazsa Render'da Manual Deploy > Deploy latest commit seç.
GitHub Pages de frontend dosyalarını yeni commit'ten sonra otomatik yayınlar.

Bu güncelleme:
- Groq'a PITLAB'ın doğrulanmış stint dağılımını ve her pitte eklenecek yakıtı ayrı ayrı gönderir.
- AI'nin ortalama stint yakıtını gerçek yakıt yüklemesi sanmasını engeller.
- Modelden Türkçe, doğal, düz metin cevap ister; yatay ayraç, tablo, Markdown ve madde işareti istemez.
- Çıktı sınırına ulaşıldığında cevabı otomatik olarak kaldığı yerden devam ettirir (en fazla iki devam isteği).
- Cevap kutusunda yükseklik sınırı veya metin kırpma uygulamaz.
- config.js içinde Render backend adresini hazır ayarlar.
- Backend ana adresinde de durum bilgisi gösterir; /health kontrolü ayrıca çalışır.
