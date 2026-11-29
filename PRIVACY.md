# Privacy Policy · Gizlilik Politikası

**Scanfend Browser Guard** browser extension for Chrome and Microsoft Edge.
Effective date: 2026-11-29 · Version 2.0 · [Türkçe metin aşağıda](#türkçe)

## English

### 1. Who receives data

Scanfend Browser Guard is open-source software (AGPL-3.0). **The maintainers of this project
receive no data from the extension, ever.** It has two modes:

- **Personal use** (no managed configuration): the extension makes **no network calls**. Your
  settings stay in your browser. No events are kept or sent.
- **Organisational use**: your organisation's administrator installs the extension through
  managed policy and points it at the organisation's **own** server. The organisation that deploys
  it (usually your employer) is the data controller under the GDPR and Turkey's Law No. 6698
  (KVKK). Direct requests about your data to that organisation.

### 2. Data that never leaves your device

All detection runs inside your browser. In either mode the following is never collected, sent or
logged:

- text you paste or type, and prompts you send to AI tools;
- form contents and file contents, including images you upload or paste (text in them is
  recognised on your device);
- passwords and password hashes;
- full web addresses (path and query) and browsing history;
- the detected national ID, tax ID, IBAN or card number itself;
- your messages, chats and contacts in WhatsApp Web and Telegram Web;
- the content and sender addresses of emails in web mail (for the IBAN-change warning, the sender
  domains you correspond with are kept only in your browser, as one-way digests);
- anything typed during a security drill.

### 3. Data sent to your organisation's server (organisational use only)

| Data | When | Purpose |
| --- | --- | --- |
| Email address of the browser profile, if signed in | Once, at enrolment | Telling devices apart |
| Browser type and version, operating system, extension version | Enrolment and heartbeat | Device inventory |
| Security events: type, time, registrable domain (e.g. `example.com`) or messaging app address, action taken, *counts* of detected data types | When an event happens | Security monitoring and reports |
| The reason you type when overriding a warning (max. 200 characters) | When you override | Audit |
| Extension and size of an uploaded file (not its content) | On a file upload event | Security monitoring |
| AI tool usage counts (tool name, uses per day) | Daily | Shadow AI report |
| Installed browser extensions (id, name, version, permissions, install type) | Daily | Finding risky extensions |
| Security drill result (campaign, scenario, outcome; no site address) | If the organisation runs a drill | Awareness training; only totals are shown |

The data goes only to the server address in the managed configuration, over HTTPS. It is not sold,
not used for advertising and not shared with the project's maintainers. The organisation's server
deletes security events after 90 days. Retention, server location and your rights (GDPR, KVKK Art.
11) are set out by your organisation.

### 4. Permissions

The permissions and why each is needed: [`docs/store/permissions.md`](docs/store/permissions.md).

### 5. Changes and contact

Changes to this policy are published at this address with a new effective date. Questions:
open an issue at <https://github.com/korkmazgozC/scanfend-browserguard/issues>. Security problems:
[`SECURITY.md`](SECURITY.md).

## Türkçe

### 1. Veriyi kim alır

Scanfend Browser Guard açık kaynak bir yazılımdır (AGPL-3.0). **Bu projenin geliştiricileri
eklentiden hiçbir zaman veri almaz.** Eklentinin iki modu vardır:

- **Kişisel kullanım** (yönetilen yapılandırma yok): eklenti **hiçbir ağ çağrısı yapmaz**.
  Ayarlarınız tarayıcınızda kalır. Olay tutulmaz ve gönderilmez.
- **Kurumsal kullanım**: kurumunuzun yöneticisi eklentiyi yönetilen politikayla kurar ve kurumun
  **kendi** sunucusuna bağlar. Eklentiyi dağıtan kurum (genellikle işvereniniz) KVKK ve GDPR
  kapsamında veri sorumlusudur. Verilerinizle ilgili taleplerinizi bu kuruma iletin.

### 2. Cihazınızdan hiç çıkmayan veriler

Tüm algılama tarayıcınızda çalışır. Her iki modda da aşağıdakiler toplanmaz, gönderilmez,
kaydedilmez:

- yapıştırdığınız veya yazdığınız metin ve yapay zeka araçlarına gönderdiğiniz istemler;
- form ve dosya içerikleri; yüklediğiniz veya yapıştırdığınız resimler dahil (içlerindeki yazı
  cihazınızda okunur);
- şifreler ve şifre özetleri;
- tam web adresleri (yol ve sorgu) ve tarama geçmişi;
- algılanan T.C. kimlik no, vergi kimlik no, IBAN veya kart numarasının kendisi;
- WhatsApp Web ve Telegram Web'deki mesajlarınız, sohbetleriniz ve kişileriniz;
- web postadaki e-postaların içeriği ve gönderen adresleri (IBAN değişikliği uyarısı için
  yazıştığınız gönderen alan adları yalnızca tarayıcınızda, tek yönlü özet olarak tutulur);
- tatbikat sırasında yazılan hiçbir şey.

### 3. Kurumunuzun sunucusuna gidenler (yalnızca kurumsal kullanım)

| Veri | Ne zaman | Amaç |
| --- | --- | --- |
| Tarayıcı profilinin e-posta adresi (oturum açıksa) | Kayıtta bir kez | Cihazları ayırt etmek |
| Tarayıcı türü ve sürümü, işletim sistemi, eklenti sürümü | Kayıt ve yaşam sinyali | Cihaz envanteri |
| Güvenlik olayları: tür, zaman, kök alan adı (ör. `ornek.com`) veya mesajlaşma uygulaması adresi, uygulanan eylem, algılanan veri türlerinin *sayısı* | Olay anında | Güvenlik izleme ve raporlar |
| Uyarıyı geçerken yazdığınız gerekçe (en çok 200 karakter) | Uyarıyı geçtiğinizde | Denetim |
| Yüklenen dosyanın uzantısı ve boyutu (içeriği değil) | Dosya yükleme olayında | Güvenlik izleme |
| Yapay zeka aracı kullanım sayıları (araç adı, günlük kullanım) | Günlük | Gölge yapay zeka raporu |
| Kurulu tarayıcı eklentileri (kimlik, ad, sürüm, izinler, kurulum türü) | Günlük | Riskli eklentileri bulmak |
| Tatbikat sonucu (kampanya, senaryo, sonuç; site adresi yok) | Kurum tatbikat başlatırsa | Farkındalık eğitimi; yalnızca toplamlar görünür |

Veriler yalnızca yönetilen yapılandırmadaki sunucu adresine HTTPS ile gider. Satılmaz, reklam için
kullanılmaz ve proje geliştiricileriyle paylaşılmaz. Kurumun sunucusu güvenlik olaylarını 90 gün
sonra siler. Saklama, sunucu konumu ve haklarınız (KVKK m.11, GDPR) kurumunuzca belirlenir.

### 4. İzinler

İzinler ve gerekçeleri: [`docs/store/permissions.md`](docs/store/permissions.md).

### 5. Değişiklikler ve iletişim

Değişiklikler yeni yürürlük tarihiyle bu adreste yayımlanır. Sorular için
<https://github.com/korkmazgozC/scanfend-browserguard/issues> adresinde bir issue açın. Güvenlik
sorunları: [`SECURITY.md`](SECURITY.md).
