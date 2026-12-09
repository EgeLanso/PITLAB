PITLAB RACE ENGINEER UPDATE

Bu paket, mevcut PITLAB GitHub projesine kopyalanacak dosyaları içerir.

Dosyaları aynı konumlara kopyala:
- backend/server.js -> backend/server.js
- app.js -> app.js
- styles.css -> styles.css
- config.js -> config.js
- .env.example -> .env.example (isteğe bağlı)

Bu güncellemede AI uzun yarış raporu yazmaz. Önce hesaplayıcının kesin stint verilerinden deterministik, tur tur pit talimatları oluşturulur. Groq yalnızca bu planı değiştirmeden kısa sürüş/yakıt tasarrufu tavsiyesi verir.

Örnek çıktı biçimi:
Başlangıç: 100 litreyle çık. İlk stint 1-37. turlar.
Tur 36: Pit'e hazırlan.
Tur 37 sonunda: Pit'e gir ve 98,05 litre ekle. Sonraki stint 38-74. turlar.

Groq çıktısı kısa Türkçe düz metindir. Markdown tabloları, tireli listeler, yatay çizgiler ve uzun raporlar yasaktır. Kesin pit turu/yakıt miktarları AI tarafından uydurulmaz; backend hesaplayıcı verisinden kendisi üretir.

Groq gpt-oss-120b için düşük reasoning effort kullanılır; cevap token sınırına ulaşırsa en fazla iki kez kaldığı yerden devam ettirilir. Arayüz yanıtın tamamını gösterir.

Render Environment:
GROQ_API_KEY = mevcut gizli anahtarın (değiştirme)
GROQ_MODEL = openai/gpt-oss-120b
ALLOWED_ORIGINS = https://egelanso.github.io

Gerçek .env dosyasını GitHub'a yükleme. API anahtarı frontend dosyalarına eklenmez.

Dosyaları kopyaladıktan sonra GitHub Desktop'ta Commit to main ve Push origin yap. Render yeni backend/server.js dosyasıyla yeniden deploy olacaktır.
