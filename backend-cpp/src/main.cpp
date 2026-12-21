// Shared Table Ledger / mess-manager C++ backend.
//
// Drop-in replacement for the TypeScript API in src/server/api-router.ts:
// same /api paths, methods, request/response JSON shapes, status codes and
// error messages, plus POST /api/auth/google/firebase (Firebase ID token,
// existing admins only). Storage is PostgreSQL via libpq when DATABASE_URL
// is set, otherwise a JSON file at DATA_PATH (same shape as the TS store).

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cctype>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include <filesystem>
#include <fstream>
#include <functional>
#include <iostream>
#include <map>
#include <memory>
#include <mutex>
#include <optional>
#include <queue>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <thread>
#include <utility>
#include <vector>

#include <httplib.h>
#include <nlohmann/json.hpp>

#include <openssl/bio.h>
#include <openssl/evp.h>
#include <openssl/hmac.h>
#include <openssl/pem.h>
#include <openssl/rand.h>
#include <openssl/sha.h>

#ifdef MESS_WITH_POSTGRES
#include <libpq-fe.h>
#endif

using json = nlohmann::json;
namespace fs = std::filesystem;

// ---------------------------------------------------------------------------
// Small utilities
// ---------------------------------------------------------------------------

static std::string envOr(const char* name, const std::string& fallback = "") {
  const char* v = std::getenv(name);
  return v ? std::string(v) : fallback;
}
static std::string trim(const std::string& s) {
  size_t b = s.find_first_not_of(" \t\r\n");
  if (b == std::string::npos) return "";
  size_t e = s.find_last_not_of(" \t\r\n");
  return s.substr(b, e - b + 1);
}
static std::string toLower(std::string s) {
  for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return s;
}
// Truncate to at most n Unicode code points (TS String.slice counts UTF-16
// code units; code points are the closest safe equivalent and never split
// a UTF-8 sequence).
static std::string utf8Slice(const std::string& s, size_t n) {
  size_t count = 0, i = 0;
  while (i < s.size() && count < n) {
    unsigned char c = static_cast<unsigned char>(s[i]);
    size_t len = (c < 0x80) ? 1 : (c >> 5) == 0x6 ? 2 : (c >> 4) == 0xE ? 3 : (c >> 3) == 0x1E ? 4 : 1;
    i += std::min(len, s.size() - i);
    ++count;
  }
  return s.substr(0, i);
}
static size_t utf8Len(const std::string& s) {
  size_t n = 0;
  for (unsigned char c : s) if ((c & 0xC0) != 0x80) ++n;
  return n;
}
static std::string urlDecode(const std::string& s) {
  std::string out;
  for (size_t i = 0; i < s.size(); ++i) {
    if (s[i] == '%' && i + 2 < s.size() && std::isxdigit((unsigned char)s[i + 1]) &&
        std::isxdigit((unsigned char)s[i + 2])) {
      out += static_cast<char>(std::stoi(s.substr(i + 1, 2), nullptr, 16));
      i += 2;
    } else if (s[i] == '+') {
      out += ' ';
    } else {
      out += s[i];
    }
  }
  return out;
}
static int64_t nowEpoch() {
  return std::chrono::duration_cast<std::chrono::seconds>(
             std::chrono::system_clock::now().time_since_epoch())
      .count();
}
static std::string isoNow() {
  auto now = std::chrono::system_clock::now();
  auto ms = std::chrono::duration_cast<std::chrono::milliseconds>(now.time_since_epoch()) % 1000;
  std::time_t t = std::chrono::system_clock::to_time_t(now);
  std::tm tm{};
  gmtime_r(&t, &tm);
  char buf[40];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02dT%02d:%02d:%02d.%03lldZ", tm.tm_year + 1900,
                tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min, tm.tm_sec,
                static_cast<long long>(ms.count()));
  return buf;
}
static std::tm localTm() {
  std::time_t t = std::time(nullptr);
  std::tm tm{};
  localtime_r(&t, &tm);
  return tm;
}
static std::string currentMonth() {
  std::tm tm = localTm();
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%04d-%02d", tm.tm_year + 1900, tm.tm_mon + 1);
  return buf;
}
static std::string currentDate() {
  std::tm tm = localTm();
  char buf[16];
  std::snprintf(buf, sizeof(buf), "%04d-%02d-%02d", tm.tm_year + 1900, tm.tm_mon + 1, tm.tm_mday);
  return buf;
}
static bool isValidMonth(const std::string& m) {
  static const std::regex re(R"(^\d{4}-\d{2}$)");
  return std::regex_match(m, re);
}
static bool isValidDate(const std::string& d) {
  static const std::regex re(R"(^(\d{4})-(\d{2})-(\d{2})$)");
  std::smatch m;
  if (!std::regex_match(d, m, re)) return false;
  int y = std::stoi(m[1]), mo = std::stoi(m[2]), da = std::stoi(m[3]);
  if (mo < 1 || mo > 12 || da < 1 || da > 31) return false;
  static const int days[] = {31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31};
  int maxd = days[mo - 1] + ((mo == 2 && ((y % 4 == 0 && y % 100 != 0) || y % 400 == 0)) ? 1 : 0);
  return da <= maxd;
}
static std::pair<std::string, std::string> monthRange(const std::string& month) {
  int y = std::stoi(month.substr(0, 4)), m = std::stoi(month.substr(5, 2));
  char a[16], b[16];
  std::snprintf(a, sizeof(a), "%04d-%02d-01", y, m);
  std::snprintf(b, sizeof(b), "%04d-%02d-01", m == 12 ? y + 1 : y, m == 12 ? 1 : m + 1);
  return {a, b};
}

// JS coercion helpers mirroring String(x ?? "") / Number(x ?? 0).
static std::string jsString(const json& v) {
  if (v.is_null()) return "";
  if (v.is_string()) return v.get<std::string>();
  if (v.is_boolean()) return v.get<bool>() ? "true" : "false";
  if (v.is_number()) {
    double d = v.get<double>();
    if (std::isfinite(d) && d == std::floor(d) && std::abs(d) < 1e15)
      return std::to_string(static_cast<long long>(d));
    std::ostringstream oss;
    oss << d;
    return oss.str();
  }
  if (v.is_array()) {
    std::string out;
    for (size_t i = 0; i < v.size(); ++i) {
      if (i) out += ",";
      out += v[i].is_null() ? "" : jsString(v[i]);
    }
    return out;
  }
  return "[object Object]";
}
static std::string fieldStr(const json& obj, const char* key) {
  if (!obj.is_object() || !obj.contains(key) || obj[key].is_null()) return "";
  return jsString(obj[key]);
}
static double jsNumber(const json& v) {
  if (v.is_number()) return v.get<double>();
  if (v.is_boolean()) return v.get<bool>() ? 1 : 0;
  if (v.is_string()) {
    std::string s = trim(v.get<std::string>());
    if (s.empty()) return 0;
    try {
      size_t pos = 0;
      double d = std::stod(s, &pos);
      return pos == s.size() ? d : std::nan("");
    } catch (...) {
      return std::nan("");
    }
  }
  return std::nan("");
}
static double fieldNum(const json& obj, const char* key, double fallback = 0) {
  if (!obj.is_object() || !obj.contains(key) || obj[key].is_null()) return fallback;
  return jsNumber(obj[key]);
}
// Emit integral doubles as JSON integers, like JS JSON.stringify(1000).
static json numJson(double d) {
  if (std::isfinite(d) && d == std::floor(d) && std::abs(d) < 9e15)
    return json(static_cast<int64_t>(d));
  return json(d);
}
static double jsonNum(const json& v) { return v.is_number() ? v.get<double>() : 0; }

// ---------------------------------------------------------------------------
// Crypto (auth-crypto.ts parity)
// ---------------------------------------------------------------------------

static std::string toHex(const unsigned char* data, size_t len) {
  static const char* h = "0123456789abcdef";
  std::string out;
  out.reserve(len * 2);
  for (size_t i = 0; i < len; ++i) {
    out += h[data[i] >> 4];
    out += h[data[i] & 0xF];
  }
  return out;
}
static std::vector<unsigned char> fromHex(const std::string& s) {
  std::vector<unsigned char> out;
  if (s.size() % 2) return out;
  for (size_t i = 0; i < s.size(); i += 2) {
    auto val = [](char c) -> int {
      if (c >= '0' && c <= '9') return c - '0';
      if (c >= 'a' && c <= 'f') return c - 'a' + 10;
      if (c >= 'A' && c <= 'F') return c - 'A' + 10;
      return -1;
    };
    int hi = val(s[i]), lo = val(s[i + 1]);
    if (hi < 0 || lo < 0) return {};
    out.push_back(static_cast<unsigned char>(hi * 16 + lo));
  }
  return out;
}
static std::vector<unsigned char> randomBytes(size_t n) {
  std::vector<unsigned char> b(n);
  RAND_bytes(b.data(), static_cast<int>(n));
  return b;
}
static std::string sha256Hex(const std::string& text) {
  unsigned char digest[SHA256_DIGEST_LENGTH];
  SHA256(reinterpret_cast<const unsigned char*>(text.data()), text.size(), digest);
  return toHex(digest, sizeof(digest));
}
// Node crypto.scryptSync(password, salt, 64) defaults: N=16384, r=8, p=1,
// and the salt is the UTF-8 bytes of the hex *string* (not decoded bytes).
static std::vector<unsigned char> scryptDerive(const std::string& password,
                                               const std::string& salt) {
  std::vector<unsigned char> key(64);
  if (EVP_PBE_scrypt(password.data(), password.size(),
                     reinterpret_cast<const unsigned char*>(salt.data()), salt.size(),
                     16384, 8, 1, 64 * 1024 * 1024, key.data(), key.size()) != 1)
    return {};
  return key;
}
static std::string hashPassword(const std::string& password) {
  std::string salt = toHex(randomBytes(16).data(), 16);
  auto derived = scryptDerive(password, salt);
  return "scrypt$" + salt + "$" + toHex(derived.data(), derived.size());
}
static bool constTimeEq(const std::string& a, const std::string& b) {
  if (a.size() != b.size()) return false;
  return CRYPTO_memcmp(a.data(), b.data(), a.size()) == 0;
}
static bool verifyPassword(const std::string& password, const std::string& stored) {
  if (stored.empty()) return false;
  if (stored.rfind("scrypt$", 0) == 0) {
    size_t p1 = stored.find('$'), p2 = stored.find('$', p1 + 1);
    if (p1 == std::string::npos || p2 == std::string::npos ||
        stored.find('$', p2 + 1) != std::string::npos)
      return false;
    std::string salt = stored.substr(p1 + 1, p2 - p1 - 1);
    std::string hexHash = stored.substr(p2 + 1);
    if (salt.empty() || hexHash.empty()) return false;
    auto derived = scryptDerive(password, salt);
    auto expected = fromHex(hexHash);
    if (derived.empty() || derived.size() != expected.size()) return false;
    return CRYPTO_memcmp(derived.data(), expected.data(), derived.size()) == 0;
  }
  // Legacy 64-char SHA-256 hex (seeded demo fixture), as in TS.
  return constTimeEq(sha256Hex(password), stored);
}
static std::string generateUuid() {
  auto b = randomBytes(16);
  b[6] = static_cast<unsigned char>((b[6] & 0x0F) | 0x40);
  b[8] = static_cast<unsigned char>((b[8] & 0x3F) | 0x80);
  char buf[40];
  std::snprintf(buf, sizeof(buf),
                "%02x%02x%02x%02x-%02x%02x-%02x%02x-%02x%02x-%02x%02x%02x%02x%02x%02x", b[0],
                b[1], b[2], b[3], b[4], b[5], b[6], b[7], b[8], b[9], b[10], b[11], b[12], b[13],
                b[14], b[15]);
  return buf;
}
static std::string generateInviteCode() {
  uint32_t v = 0;
  RAND_bytes(reinterpret_cast<unsigned char*>(&v), sizeof(v));
  char buf[8];
  std::snprintf(buf, sizeof(buf), "%06u", v % 1000000);
  return buf;
}
static std::string generateSecureToken(size_t bytes = 24) {
  auto b = randomBytes(bytes);
  return toHex(b.data(), b.size());
}

static std::string base64UrlEncode(const std::string& input) {
  std::string out;
  out.resize(4 * ((input.size() + 2) / 3));
  int len = EVP_EncodeBlock(reinterpret_cast<unsigned char*>(&out[0]),
                            reinterpret_cast<const unsigned char*>(input.data()),
                            static_cast<int>(input.size()));
  out.resize(len > 0 ? len : 0);
  for (char& c : out) {
    if (c == '+') c = '-';
    if (c == '/') c = '_';
  }
  while (!out.empty() && out.back() == '=') out.pop_back();
  return out;
}
static std::optional<std::string> base64UrlDecode(const std::string& input) {
  std::string s = input;
  for (char& c : s) {
    if (c == '-') c = '+';
    if (c == '_') c = '/';
  }
  while (s.size() % 4) s += '=';
  std::string out;
  out.resize(s.size());
  int len = EVP_DecodeBlock(reinterpret_cast<unsigned char*>(&out[0]),
                            reinterpret_cast<const unsigned char*>(s.data()),
                            static_cast<int>(s.size()));
  if (len < 0) return std::nullopt;
  size_t pad = 0;
  for (size_t i = s.size(); i > 0 && s[i - 1] == '='; --i) ++pad;
  out.resize(static_cast<size_t>(len) - pad);
  return out;
}

static std::string jwtSecret() {
  static std::string secret = [] {
    std::string configured = trim(envOr("JWT_SECRET"));
    if (!configured.empty()) return configured;
    auto b = randomBytes(32);
    return toHex(b.data(), b.size());
  }();
  return secret;
}
struct Claims {
  std::string userId, role, messId;
  std::optional<std::string> memberId;
  int64_t issuedAt = 0, expiresAt = 0;
};
static std::string createJwt(const std::string& userId, const std::string& role,
                             const std::string& messId,
                             const std::optional<std::string>& memberId) {
  int64_t now = nowEpoch();
  json header = {{"alg", "HS256"}, {"typ", "JWT"}};
  json payload = {{"sub", userId}, {"role", role}, {"mess_id", messId},
                  {"iat", now},    {"exp", now + 30 * 24 * 3600}};
  if (memberId) payload["member_id"] = *memberId;
  std::string signingInput = base64UrlEncode(header.dump()) + "." + base64UrlEncode(payload.dump());
  unsigned char sig[EVP_MAX_MD_SIZE];
  unsigned int sigLen = 0;
  std::string secret = jwtSecret();
  HMAC(EVP_sha256(), secret.data(), static_cast<int>(secret.size()),
       reinterpret_cast<const unsigned char*>(signingInput.data()), signingInput.size(), sig,
       &sigLen);
  return signingInput + "." +
         base64UrlEncode(std::string(reinterpret_cast<char*>(sig), sigLen));
}
static std::optional<Claims> verifyJwt(const std::string& token) {
  size_t p1 = token.find('.'), p2 = token.find('.', p1 == std::string::npos ? 0 : p1 + 1);
  if (p1 == std::string::npos || p2 == std::string::npos ||
      token.find('.', p2 + 1) != std::string::npos)
    return std::nullopt;
  std::string signingInput = token.substr(0, p2);
  std::string sig = token.substr(p2 + 1);
  if (p1 == 0 || p2 == p1 + 1 || sig.empty()) return std::nullopt;
  unsigned char mac[EVP_MAX_MD_SIZE];
  unsigned int macLen = 0;
  std::string secret = jwtSecret();
  HMAC(EVP_sha256(), secret.data(), static_cast<int>(secret.size()),
       reinterpret_cast<const unsigned char*>(signingInput.data()), signingInput.size(), mac,
       &macLen);
  std::string expected =
      base64UrlEncode(std::string(reinterpret_cast<char*>(mac), macLen));
  if (!constTimeEq(sig, expected)) return std::nullopt;
  auto decoded = base64UrlDecode(token.substr(p1 + 1, p2 - p1 - 1));
  if (!decoded) return std::nullopt;
  json payload = json::parse(*decoded, nullptr, false);
  if (payload.is_discarded() || !payload.is_object()) return std::nullopt;
  std::string sub = fieldStr(payload, "sub"), messId = fieldStr(payload, "mess_id");
  int64_t exp = payload.contains("exp") && payload["exp"].is_number()
                    ? payload["exp"].get<int64_t>()
                    : 0;
  if (sub.empty() || messId.empty() || exp <= nowEpoch()) return std::nullopt;
  Claims c;
  c.userId = sub;
  c.role = fieldStr(payload, "role").empty() ? "member" : fieldStr(payload, "role");
  c.messId = messId;
  if (payload.contains("member_id") && payload["member_id"].is_string())
    c.memberId = payload["member_id"].get<std::string>();
  c.issuedAt = payload.contains("iat") && payload["iat"].is_number()
                   ? payload["iat"].get<int64_t>()
                   : nowEpoch();
  c.expiresAt = exp;
  return c;
}

// ---------------------------------------------------------------------------
// Storage
// ---------------------------------------------------------------------------

static const std::vector<std::string> DEFAULT_MEAL_CATS = {
    "Rice", "Vegetables", "Fish & meat", "Eggs", "Cooking oil", "Spices", "Other food"};
static const std::vector<std::string> DEFAULT_HOUSE_CATS = {
    "Wi-Fi", "Electricity", "Gas", "Water", "Cleaning", "Other household"};

struct Store {
  virtual ~Store() = default;
  virtual bool isPostgres() const = 0;
  virtual std::optional<json> userByEmail(const std::string& email) = 0;
  virtual std::optional<json> userById(const std::string& id) = 0;
  virtual void createUser(const json& user) = 0;
  virtual void createMess(const json& mess) = 0;
  virtual std::optional<json> messById(const std::string& id) = 0;
  virtual std::optional<json> messByInviteCode(const std::string& code) = 0;
  virtual void updateMess(const json& mess) = 0;
  virtual void regenerateInviteCode(const std::string& messId, const std::string& code) = 0;
  virtual std::vector<json> members(const std::string& messId) = 0;
  virtual std::optional<json> memberById(const std::string& id) = 0;
  virtual void addMember(const json& member) = 0;
  virtual void updateMemberStatus(const std::string& id, const std::string& status) = 0;
  virtual void deleteMember(const std::string& id) = 0;
  virtual std::vector<json> meals(const std::string& messId, const std::string& month) = 0;
  virtual void upsertMeals(const std::vector<json>& meals) = 0;
  virtual std::vector<json> expenses(const std::string& messId, const std::string& month) = 0;
  virtual std::optional<json> expenseById(const std::string& id) = 0;
  virtual void addExpenses(const std::vector<json>& expenses) = 0;
  virtual void updateExpense(const json& expense) = 0;
  virtual void deleteExpense(const std::string& id) = 0;
  virtual std::vector<json> payments(const std::string& messId, const std::string& month) = 0;
  virtual std::optional<json> paymentById(const std::string& id) = 0;
  virtual void addPayments(const std::vector<json>& payments) = 0;
  virtual void deletePayment(const std::string& id) = 0;
  virtual std::vector<json> notifications(const std::string& messId,
                                          const std::optional<std::string>& memberId,
                                          bool isAdmin) = 0;
  virtual std::optional<json> notificationById(const std::string& id) = 0;
  virtual void addNotification(const json& notif) = 0;
  virtual void deleteNotification(const std::string& id) = 0;
  virtual void createGuestSession(const json& session) = 0;
  virtual std::optional<json> guestSession(const std::string& token) = 0;
  virtual void createAuthSession(const json& session) = 0;
  virtual std::optional<json> authSessionByHash(const std::string& hash) = 0;
  virtual void revokeSession(const std::string& token, const std::string& hash) = 0;
};

static json withCategories(json mess) {
  if (!mess.contains("meal_categories") || !mess["meal_categories"].is_array())
    mess["meal_categories"] = DEFAULT_MEAL_CATS;
  if (!mess.contains("household_categories") || !mess["household_categories"].is_array())
    mess["household_categories"] = DEFAULT_HOUSE_CATS;
  return mess;
}

// JSON-file store: same on-disk shape as the TS LocalStore.
class JsonStore : public Store {
 public:
  explicit JsonStore(std::string path) : path_(std::move(path)) { load(); }
  bool isPostgres() const override { return false; }

  std::optional<json> userByEmail(const std::string& email) override {
    std::lock_guard<std::mutex> lk(mu_);
    std::string clean = toLower(trim(email));
    for (auto& u : data_["users"])
      if (toLower(fieldStr(u, "email")) == clean) return u;
    return std::nullopt;
  }
  std::optional<json> userById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    return findById(data_["users"], id);
  }
  void createUser(const json& user) override {
    std::lock_guard<std::mutex> lk(mu_);
    json u = user;
    u["email"] = toLower(trim(fieldStr(u, "email")));
    data_["users"].push_back(u);
    saveLocked();
  }
  void createMess(const json& mess) override {
    std::lock_guard<std::mutex> lk(mu_);
    data_["messes"].push_back(withCategories(mess));
    saveLocked();
  }
  std::optional<json> messById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    auto m = findById(data_["messes"], id);
    if (m) *m = withCategories(*m);
    return m;
  }
  std::optional<json> messByInviteCode(const std::string& code) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& m : data_["messes"])
      if (trim(fieldStr(m, "invite_code")) == trim(code)) return withCategories(m);
    return std::nullopt;
  }
  void updateMess(const json& mess) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& m : data_["messes"])
      if (fieldStr(m, "id") == fieldStr(mess, "id")) m = mess;
    saveLocked();
  }
  void regenerateInviteCode(const std::string& messId, const std::string& code) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& m : data_["messes"])
      if (fieldStr(m, "id") == messId) m["invite_code"] = code;
    saveLocked();
  }
  std::vector<json> members(const std::string& messId) override {
    std::lock_guard<std::mutex> lk(mu_);
    return filter(data_["members"], [&](const json& m) { return fieldStr(m, "mess_id") == messId; });
  }
  std::optional<json> memberById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    return findById(data_["members"], id);
  }
  void addMember(const json& member) override {
    std::lock_guard<std::mutex> lk(mu_);
    data_["members"].push_back(member);
    saveLocked();
  }
  void updateMemberStatus(const std::string& id, const std::string& status) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& m : data_["members"])
      if (fieldStr(m, "id") == id) m["status"] = status;
    saveLocked();
  }
  void deleteMember(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    eraseWhere(data_["members"], [&](const json& m) { return fieldStr(m, "id") == id; });
    eraseWhere(data_["meals"], [&](const json& m) { return fieldStr(m, "member_id") == id; });
    eraseWhere(data_["payments"], [&](const json& p) { return fieldStr(p, "member_id") == id; });
    saveLocked();
  }
  std::vector<json> meals(const std::string& messId, const std::string& month) override {
    std::lock_guard<std::mutex> lk(mu_);
    auto [start, end] = monthRange(month);
    return filter(data_["meals"], [&](const json& m) {
      std::string d = fieldStr(m, "date");
      return fieldStr(m, "mess_id") == messId && d >= start && d < end;
    });
  }
  void upsertMeals(const std::vector<json>& rows) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& row : rows) {
      bool found = false;
      for (auto& m : data_["meals"]) {
        if (fieldStr(m, "mess_id") == fieldStr(row, "mess_id") &&
            fieldStr(m, "member_id") == fieldStr(row, "member_id") &&
            fieldStr(m, "date") == fieldStr(row, "date")) {
          m["breakfast"] = row["breakfast"];
          m["lunch"] = row["lunch"];
          m["dinner"] = row["dinner"];
          found = true;
          break;
        }
      }
      if (!found) {
        json m = row;
        m["id"] = generateUuid();
        data_["meals"].push_back(m);
      }
    }
    saveLocked();
  }
  std::vector<json> expenses(const std::string& messId, const std::string& month) override {
    std::lock_guard<std::mutex> lk(mu_);
    auto [start, end] = monthRange(month);
    auto out = filter(data_["expenses"], [&](const json& e) {
      std::string d = fieldStr(e, "date");
      return fieldStr(e, "mess_id") == messId && d >= start && d < end;
    });
    std::stable_sort(out.begin(), out.end(),
                     [](const json& a, const json& b) { return fieldStr(a, "date") > fieldStr(b, "date"); });
    return out;
  }
  std::optional<json> expenseById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    return findById(data_["expenses"], id);
  }
  void addExpenses(const std::vector<json>& rows) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto it = rows.rbegin(); it != rows.rend(); ++it)
      data_["expenses"].insert(data_["expenses"].begin(), *it);
    saveLocked();
  }
  void updateExpense(const json& expense) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& e : data_["expenses"])
      if (fieldStr(e, "id") == fieldStr(expense, "id")) e = expense;
    saveLocked();
  }
  void deleteExpense(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    eraseWhere(data_["expenses"], [&](const json& e) { return fieldStr(e, "id") == id; });
    saveLocked();
  }
  std::vector<json> payments(const std::string& messId, const std::string& month) override {
    std::lock_guard<std::mutex> lk(mu_);
    auto [start, end] = monthRange(month);
    auto out = filter(data_["payments"], [&](const json& p) {
      std::string d = fieldStr(p, "date");
      return fieldStr(p, "mess_id") == messId && d >= start && d < end;
    });
    std::stable_sort(out.begin(), out.end(),
                     [](const json& a, const json& b) { return fieldStr(a, "date") > fieldStr(b, "date"); });
    return out;
  }
  std::optional<json> paymentById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    return findById(data_["payments"], id);
  }
  void addPayments(const std::vector<json>& rows) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto it = rows.rbegin(); it != rows.rend(); ++it)
      data_["payments"].insert(data_["payments"].begin(), *it);
    saveLocked();
  }
  void deletePayment(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    eraseWhere(data_["payments"], [&](const json& p) { return fieldStr(p, "id") == id; });
    saveLocked();
  }
  std::vector<json> notifications(const std::string& messId,
                                  const std::optional<std::string>& memberId,
                                  bool isAdmin) override {
    std::lock_guard<std::mutex> lk(mu_);
    auto out = filter(data_["notifications"], [&](const json& n) {
      if (fieldStr(n, "mess_id") != messId) return false;
      if (isAdmin || !n.contains("recipient_id") || n["recipient_id"].is_null()) return true;
      if (memberId && (fieldStr(n, "recipient_id") == *memberId ||
                       fieldStr(n, "sender_id") == *memberId))
        return true;
      return false;
    });
    std::stable_sort(out.begin(), out.end(), [](const json& a, const json& b) {
      return fieldStr(a, "created_at") > fieldStr(b, "created_at");
    });
    return out;
  }
  std::optional<json> notificationById(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    return findById(data_["notifications"], id);
  }
  void addNotification(const json& notif) override {
    std::lock_guard<std::mutex> lk(mu_);
    data_["notifications"].insert(data_["notifications"].begin(), notif);
    saveLocked();
  }
  void deleteNotification(const std::string& id) override {
    std::lock_guard<std::mutex> lk(mu_);
    eraseWhere(data_["notifications"], [&](const json& n) { return fieldStr(n, "id") == id; });
    saveLocked();
  }
  void createGuestSession(const json& session) override {
    std::lock_guard<std::mutex> lk(mu_);
    data_["guestSessions"].push_back(session);
    saveLocked();
  }
  std::optional<json> guestSession(const std::string& token) override {
    std::lock_guard<std::mutex> lk(mu_);
    int64_t now = nowEpoch();
    for (auto& s : data_["guestSessions"])
      if (fieldStr(s, "token") == token && !s.value("revoked", false) &&
          s.value("expires_at", int64_t{0}) > now)
        return s;
    return std::nullopt;
  }
  void createAuthSession(const json& session) override {
    std::lock_guard<std::mutex> lk(mu_);
    // Register + login within the same second mint an identical JWT; keep
    // one session row per token hash instead of duplicating it.
    eraseWhere(data_["authSessions"], [&](const json& s) {
      return fieldStr(s, "token_hash") == fieldStr(session, "token_hash");
    });
    data_["authSessions"].push_back(session);
    saveLocked();
  }
  std::optional<json> authSessionByHash(const std::string& hash) override {
    std::lock_guard<std::mutex> lk(mu_);
    for (auto& s : data_["authSessions"])
      if (fieldStr(s, "token_hash") == hash) return s;
    return std::nullopt;
  }
  void revokeSession(const std::string& token, const std::string& hash) override {
    std::lock_guard<std::mutex> lk(mu_);
    bool dirty = false;
    for (auto& s : data_["authSessions"])
      if (fieldStr(s, "token_hash") == hash) { s["revoked"] = true; dirty = true; }
    for (auto& s : data_["guestSessions"])
      if (fieldStr(s, "token") == token) { s["revoked"] = true; dirty = true; }
    if (dirty) saveLocked();
  }

 private:
  static std::optional<json> findById(const json& arr, const std::string& id) {
    for (auto& item : arr)
      if (fieldStr(item, "id") == id) return item;
    return std::nullopt;
  }
  static std::vector<json> filter(const json& arr, const std::function<bool(const json&)>& pred) {
    std::vector<json> out;
    for (auto& item : arr)
      if (pred(item)) out.push_back(item);
    return out;
  }
  static void eraseWhere(json& arr, const std::function<bool(const json&)>& pred) {
    json kept = json::array();
    for (auto& item : arr)
      if (!pred(item)) kept.push_back(item);
    arr = kept;
  }
  void load() {
    std::ifstream in(path_);
    if (in) {
      json parsed = json::parse(in, nullptr, false);
      if (!parsed.is_discarded() && parsed.is_object()) {
        data_ = emptyStore();
        for (auto& [k, v] : parsed.items())
          if (data_.contains(k) && v.is_array()) data_[k] = v;
        return;
      }
    }
    data_ = initialStore();
    if (!data_["messes"].empty()) saveLocked();
  }
  void saveLocked() {
    try {
      fs::path p(path_);
      if (p.has_parent_path()) fs::create_directories(p.parent_path());
      std::string tmp = path_ + ".tmp";
      {
        std::ofstream out(tmp, std::ios::trunc);
        out << data_.dump(2);
      }
      fs::rename(tmp, p);
    } catch (...) {
      // Read-only filesystem: keep serving from memory, like the TS store.
    }
  }
  static json emptyStore() {
    return {{"users", json::array()},         {"messes", json::array()},
            {"members", json::array()},       {"meals", json::array()},
            {"expenses", json::array()},      {"payments", json::array()},
            {"notifications", json::array()}, {"guestSessions", json::array()},
            {"authSessions", json::array()}};
  }
  static json initialStore() {
    // Mirror db.ts: empty store under test, otherwise the demo seed.
    if (envOr("VITEST") == "true" || envOr("TEST") == "true") return emptyStore();
    std::string nowIso = isoNow(), today = nowIso.substr(0, 10), month = nowIso.substr(0, 7);
    json s = emptyStore();
    s["users"] = {{{"id", "usr_demo_admin_1"},
                   {"email", "admin@mess.com"},
                   {"password_hash", hashPassword("password123")},
                   {"name", "Mess Admin"},
                   {"mess_id", "mess_demo_central_1"},
                   {"role", "admin"},
                   {"created_at", nowIso}}};
    s["messes"] = {{{"id", "mess_demo_central_1"},
                    {"owner_id", "usr_demo_admin_1"},
                    {"name", "Dhaka Central Mess"},
                    {"address", "Block C, Bashundhara R/A, Dhaka"},
                    {"manager", "Mess Admin"},
                    {"start_day", 1},
                    {"currency", "BDT (৳)"},
                    {"invite_code", "123456"},
                    {"show_invite_to_members", true},
                    {"meal_categories", DEFAULT_MEAL_CATS},
                    {"household_categories", DEFAULT_HOUSE_CATS},
                    {"created_at", nowIso}}};
    auto member = [&](const char* id, json userId, const char* role, const char* name,
                      const char* phone, const char* room, const char* tone) {
      return json{{"id", id}, {"mess_id", "mess_demo_central_1"}, {"user_id", userId},
                  {"role", role}, {"name", name}, {"phone", phone}, {"room", room},
                  {"joined", today}, {"status", "active"}, {"tone", tone},
                  {"created_at", nowIso}};
    };
    s["members"] = {member("mem_admin", "usr_demo_admin_1", "admin", "Mess Admin",
                           "01711-000000", "A-1", "primary"),
                    member("mem_rahim", nullptr, "member", "Rahim Uddin", "01711-234567", "A-2",
                           "mint"),
                    member("mem_tanvir", nullptr, "member", "Tanvir Hasan", "01812-345678",
                           "B-1", "peach")};
    s["meals"] = {{{"id", "ml_demo_1"}, {"mess_id", "mess_demo_central_1"},
                   {"member_id", "mem_admin"}, {"date", month + "-01"}, {"breakfast", 1},
                   {"lunch", 1}, {"dinner", 1}},
                  {{"id", "ml_demo_2"}, {"mess_id", "mess_demo_central_1"},
                   {"member_id", "mem_rahim"}, {"date", month + "-01"}, {"breakfast", 1},
                   {"lunch", 1}, {"dinner", 1}},
                  {{"id", "ml_demo_3"}, {"mess_id", "mess_demo_central_1"},
                   {"member_id", "mem_tanvir"}, {"date", month + "-01"}, {"breakfast", 0},
                   {"lunch", 1}, {"dinner", 1}}};
    s["expenses"] = {{{"id", "exp_demo_1"}, {"mess_id", "mess_demo_central_1"},
                      {"date", month + "-01"}, {"type", "meal"}, {"category", "Rice"},
                      {"description", "Miniket rice & daily bazar"}, {"amount", 1850},
                      {"member_id", "mem_admin"}, {"method", "Cash"}, {"created_at", nowIso}},
                     {{"id", "exp_demo_2"}, {"mess_id", "mess_demo_central_1"},
                      {"date", month + "-01"}, {"type", "household"}, {"category", "Wi-Fi"},
                      {"description", "Monthly fiber internet bill"}, {"amount", 1200},
                      {"member_id", "mem_admin"}, {"method", "bKash"}, {"created_at", nowIso}}};
    auto payment = [&](const char* id, const char* memberId, int amount, const char* method) {
      return json{{"id", id}, {"mess_id", "mess_demo_central_1"}, {"date", month + "-01"},
                  {"member_id", memberId}, {"amount", amount}, {"method", method},
                  {"kind", "Deposit"}, {"reference", "Monthly deposit"},
                  {"created_at", nowIso}};
    };
    s["payments"] = {payment("pay_demo_1", "mem_admin", 4000, "Cash"),
                     payment("pay_demo_2", "mem_rahim", 3500, "bKash"),
                     payment("pay_demo_3", "mem_tanvir", 3500, "Nagad")};
    s["notifications"] = {{{"id", "ntf_demo_1"},
                           {"mess_id", "mess_demo_central_1"},
                           {"sender_id", "mem_admin"},
                           {"recipient_id", nullptr},
                           {"title", "Welcome to Mess Manager!"},
                           {"message", "Welcome everyone! You can view meals, bazar records, "
                                       "and monthly balances here anytime."},
                           {"type", "notice"},
                           {"created_at", nowIso}}};
    return s;
  }

  std::string path_;
  json data_;
  std::mutex mu_;
};

#ifdef MESS_WITH_POSTGRES
// PostgreSQL store via libpq. Every query is parameterized (PQexecParams);
// a single connection guarded by a mutex keeps it thread-safe.
class PgStore : public Store {
 public:
  explicit PgStore(std::string url) : url_(std::move(url)) {
    // Neon/Render require TLS; keep localhost plain like db.ts.
    bool local = url_.find("localhost") != std::string::npos ||
                 url_.find("127.0.0.1") != std::string::npos;
    if (!local && url_.find("sslmode=") == std::string::npos)
      url_ += (url_.find('?') == std::string::npos ? "?" : "&") + std::string("sslmode=require");
    conn_ = PQconnectdb(url_.c_str());
    if (!conn_ || PQstatus(conn_) != CONNECTION_OK)
      throw std::runtime_error("Could not connect to PostgreSQL");
    migrate();
  }
  ~PgStore() override {
    if (conn_) PQfinish(conn_);
  }
  bool isPostgres() const override { return true; }

  std::optional<json> userByEmail(const std::string& email) override {
    auto rows = query(userSql("WHERE LOWER(email) = $1"), {toLower(trim(email))});
    return rows.empty() ? std::nullopt : std::optional<json>(mapUser(rows[0]));
  }
  std::optional<json> userById(const std::string& id) override {
    auto rows = query(userSql("WHERE id = $1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapUser(rows[0]));
  }
  void createUser(const json& u) override {
    query("INSERT INTO mess_users (id, email, password_hash, name, mess_id, role, created_at) "
          "VALUES ($1,$2,$3,$4,$5,$6,$7::timestamptz)",
          {fieldStr(u, "id"), toLower(trim(fieldStr(u, "email"))), fieldStr(u, "password_hash"),
           fieldStr(u, "name"), fieldStr(u, "mess_id"), fieldStr(u, "role"),
           fieldStr(u, "created_at")});
  }
  void createMess(const json& m0) override {
    json m = withCategories(m0);
    query("INSERT INTO messes (id, owner_id, name, address, manager, start_day, currency, "
          "invite_code, show_invite_to_members, meal_categories, household_categories, created_at) "
          "VALUES ($1,$2,$3,$4,$5,$6::int,$7,$8,$9::boolean,$10::text[],$11::text[],"
          "$12::timestamptz)",
          {fieldStr(m, "id"), fieldStr(m, "owner_id"), fieldStr(m, "name"),
           fieldStr(m, "address"), fieldStr(m, "manager"),
           std::to_string(static_cast<int>(jsonNum(m.value("start_day", json(1))))),
           fieldStr(m, "currency"), fieldStr(m, "invite_code"),
           m.value("show_invite_to_members", true) ? "true" : "false",
           pgArray(m["meal_categories"]), pgArray(m["household_categories"]),
           fieldStr(m, "created_at")});
  }
  std::optional<json> messById(const std::string& id) override {
    auto rows = query(messSql("WHERE id = $1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapMess(rows[0]));
  }
  std::optional<json> messByInviteCode(const std::string& code) override {
    auto rows = query(messSql("WHERE TRIM(invite_code) = $1"), {trim(code)});
    return rows.empty() ? std::nullopt : std::optional<json>(mapMess(rows[0]));
  }
  void updateMess(const json& m) override {
    query("UPDATE messes SET name=$2, address=$3, manager=$4, start_day=$5::int, currency=$6, "
          "show_invite_to_members=$7::boolean, meal_categories=$8::text[], "
          "household_categories=$9::text[] WHERE id=$1",
          {fieldStr(m, "id"), fieldStr(m, "name"), fieldStr(m, "address"),
           fieldStr(m, "manager"),
           std::to_string(static_cast<int>(jsonNum(m.value("start_day", json(1))))),
           fieldStr(m, "currency"), m.value("show_invite_to_members", true) ? "true" : "false",
           pgArray(m.value("meal_categories", json(DEFAULT_MEAL_CATS))),
           pgArray(m.value("household_categories", json(DEFAULT_HOUSE_CATS)))});
  }
  void regenerateInviteCode(const std::string& messId, const std::string& code) override {
    query("UPDATE messes SET invite_code=$2 WHERE id=$1", {messId, code});
  }
  std::vector<json> members(const std::string& messId) override {
    auto rows = query(memberSql("WHERE mess_id=$1 ORDER BY created_at ASC"), {messId});
    return mapAll(rows, mapMember);
  }
  std::optional<json> memberById(const std::string& id) override {
    auto rows = query(memberSql("WHERE id=$1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapMember(rows[0]));
  }
  void addMember(const json& m) override {
    query("INSERT INTO mess_members (id, mess_id, user_id, role, name, phone, room, joined, "
          "status, tone, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::date,$9,$10,"
          "$11::timestamptz)",
          {fieldStr(m, "id"), fieldStr(m, "mess_id"), optStr(m, "user_id"),
           fieldStr(m, "role"), fieldStr(m, "name"), fieldStr(m, "phone"), fieldStr(m, "room"),
           fieldStr(m, "joined"), fieldStr(m, "status"), fieldStr(m, "tone"),
           fieldStr(m, "created_at")});
  }
  void updateMemberStatus(const std::string& id, const std::string& status) override {
    query("UPDATE mess_members SET status=$2 WHERE id=$1", {id, status});
  }
  void deleteMember(const std::string& id) override {
    query("DELETE FROM mess_members WHERE id=$1", {id});
  }
  std::vector<json> meals(const std::string& messId, const std::string& month) override {
    auto [start, end] = monthRange(month);
    auto rows = query("SELECT id, mess_id, member_id, date::text AS date, breakfast::float8 AS "
                      "breakfast, lunch::float8 AS lunch, dinner::float8 AS dinner FROM mess_meals "
                      "WHERE mess_id=$1 AND date>=$2::date AND date<$3::date ORDER BY date ASC",
                      {messId, start, end});
    return mapAll(rows, [](const Row& r) {
      return json{{"id", r.at("id")}, {"mess_id", r.at("mess_id")},
                  {"member_id", r.at("member_id")}, {"date", r.at("date").substr(0, 10)},
                  {"breakfast", numJson(std::stod(r.at("breakfast")))},
                  {"lunch", numJson(std::stod(r.at("lunch")))},
                  {"dinner", numJson(std::stod(r.at("dinner")))}};
    });
  }
  void upsertMeals(const std::vector<json>& rows) override {
    for (auto& m : rows)
      query("INSERT INTO mess_meals (id, mess_id, member_id, date, breakfast, lunch, dinner) "
            "VALUES ($1,$2,$3,$4::date,$5::numeric,$6::numeric,$7::numeric) "
            "ON CONFLICT (mess_id, member_id, date) DO UPDATE SET "
            "breakfast=EXCLUDED.breakfast, lunch=EXCLUDED.lunch, dinner=EXCLUDED.dinner",
            {generateUuid(), fieldStr(m, "mess_id"), fieldStr(m, "member_id"),
             fieldStr(m, "date"), numParam(m["breakfast"]), numParam(m["lunch"]),
             numParam(m["dinner"])});
  }
  std::vector<json> expenses(const std::string& messId, const std::string& month) override {
    auto [start, end] = monthRange(month);
    auto rows = query(expenseSql("WHERE mess_id=$1 AND date>=$2::date AND date<$3::date "
                                 "ORDER BY date DESC, created_at DESC"),
                      {messId, start, end});
    return mapAll(rows, mapExpense);
  }
  std::optional<json> expenseById(const std::string& id) override {
    auto rows = query(expenseSql("WHERE id=$1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapExpense(rows[0]));
  }
  void addExpenses(const std::vector<json>& rows) override {
    for (auto& e : rows)
      query("INSERT INTO mess_expenses (id, mess_id, date, type, category, description, amount, "
            "member_id, method, created_at) VALUES ($1,$2,$3::date,$4,$5,$6,$7::numeric,$8,$9,"
            "$10::timestamptz)",
            {fieldStr(e, "id"), fieldStr(e, "mess_id"), fieldStr(e, "date"),
             fieldStr(e, "type"), fieldStr(e, "category"), fieldStr(e, "description"),
             numParam(e["amount"]), optStr(e, "member_id"), fieldStr(e, "method"),
             fieldStr(e, "created_at")});
  }
  void updateExpense(const json& e) override {
    query("UPDATE mess_expenses SET date=$2::date, type=$3, category=$4, description=$5, "
          "amount=$6::numeric, member_id=$7, method=$8 WHERE id=$1",
          {fieldStr(e, "id"), fieldStr(e, "date"), fieldStr(e, "type"),
           fieldStr(e, "category"), fieldStr(e, "description"), numParam(e["amount"]),
           optStr(e, "member_id"), fieldStr(e, "method")});
  }
  void deleteExpense(const std::string& id) override {
    query("DELETE FROM mess_expenses WHERE id=$1", {id});
  }
  std::vector<json> payments(const std::string& messId, const std::string& month) override {
    auto [start, end] = monthRange(month);
    auto rows = query(paymentSql("WHERE mess_id=$1 AND date>=$2::date AND date<$3::date "
                                 "ORDER BY date DESC, created_at DESC"),
                      {messId, start, end});
    return mapAll(rows, mapPayment);
  }
  std::optional<json> paymentById(const std::string& id) override {
    auto rows = query(paymentSql("WHERE id=$1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapPayment(rows[0]));
  }
  void addPayments(const std::vector<json>& rows) override {
    for (auto& p : rows)
      query("INSERT INTO payments (id, mess_id, date, member_id, amount, method, kind, "
            "reference, created_at) VALUES ($1,$2,$3::date,$4,$5::numeric,$6,$7,$8,"
            "$9::timestamptz)",
            {fieldStr(p, "id"), fieldStr(p, "mess_id"), fieldStr(p, "date"),
             fieldStr(p, "member_id"), numParam(p["amount"]), fieldStr(p, "method"),
             fieldStr(p, "kind"), fieldStr(p, "reference"), fieldStr(p, "created_at")});
  }
  void deletePayment(const std::string& id) override {
    query("DELETE FROM payments WHERE id=$1", {id});
  }
  std::vector<json> notifications(const std::string& messId,
                                  const std::optional<std::string>& memberId,
                                  bool isAdmin) override {
    std::vector<Row> rows;
    if (isAdmin) {
      rows = query(notifSql("WHERE mess_id=$1 ORDER BY created_at DESC"), {messId});
    } else if (memberId) {
      rows = query(notifSql("WHERE mess_id=$1 AND (recipient_id=$2 OR sender_id=$2 OR "
                            "recipient_id IS NULL) ORDER BY created_at DESC"),
                   {messId, *memberId});
    } else {
      rows = query(notifSql("WHERE mess_id=$1 AND recipient_id IS NULL "
                            "ORDER BY created_at DESC"),
                   {messId});
    }
    return mapAll(rows, mapNotification);
  }
  std::optional<json> notificationById(const std::string& id) override {
    auto rows = query(notifSql("WHERE id=$1"), {id});
    return rows.empty() ? std::nullopt : std::optional<json>(mapNotification(rows[0]));
  }
  void addNotification(const json& n) override {
    query("INSERT INTO mess_notifications (id, mess_id, sender_id, recipient_id, title, "
          "message, type, created_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::timestamptz)",
          {fieldStr(n, "id"), fieldStr(n, "mess_id"), optStr(n, "sender_id"),
           optStr(n, "recipient_id"), fieldStr(n, "title"), fieldStr(n, "message"),
           fieldStr(n, "type"), fieldStr(n, "created_at")});
  }
  void deleteNotification(const std::string& id) override {
    query("DELETE FROM mess_notifications WHERE id=$1", {id});
  }
  void createGuestSession(const json& s) override {
    query("INSERT INTO mess_guest_sessions (id, token, mess_id, member_id, role, expires_at, "
          "created_at) VALUES ($1,$2,$3,$4,$5,to_timestamp($6::bigint),$7::timestamptz)",
          {fieldStr(s, "id"), fieldStr(s, "token"), fieldStr(s, "mess_id"),
           optStr(s, "member_id"), fieldStr(s, "role"),
           std::to_string(s.value("expires_at", int64_t{0})), fieldStr(s, "created_at")});
  }
  std::optional<json> guestSession(const std::string& token) override {
    auto rows = query(
        "SELECT id, token, mess_id, member_id, role, "
        "EXTRACT(EPOCH FROM expires_at)::bigint::text AS expires_at, revoked::text AS revoked, "
        + isoCol("created_at") +
            " FROM mess_guest_sessions WHERE token=$1 AND revoked=FALSE AND expires_at>NOW() "
            "LIMIT 1",
        {token});
    if (rows.empty()) return std::nullopt;
    auto& r = rows[0];
    return json{{"id", r.at("id")}, {"token", r.at("token")}, {"mess_id", r.at("mess_id")},
                {"member_id", nullOr(r, "member_id")}, {"role", r.at("role")},
                {"expires_at", std::stoll(r.at("expires_at"))},
                {"revoked", r.at("revoked") == "true"}, {"created_at", r.at("created_at")}};
  }
  void createAuthSession(const json& s) override {
    // Register + login within the same second mint an identical JWT, so
    // upsert on token_hash instead of violating the unique constraint.
    query("INSERT INTO mess_auth_sessions (id, token_hash, user_id, mess_id, member_id, role, "
          "expires_at, created_at) VALUES ($1,$2,$3,$4,$5,$6,to_timestamp($7::bigint),"
          "$8::timestamptz) ON CONFLICT (token_hash) DO UPDATE SET revoked=FALSE, "
          "expires_at=EXCLUDED.expires_at, user_id=EXCLUDED.user_id, "
          "mess_id=EXCLUDED.mess_id, member_id=EXCLUDED.member_id, role=EXCLUDED.role",
          {fieldStr(s, "id"), fieldStr(s, "token_hash"), fieldStr(s, "user_id"),
           fieldStr(s, "mess_id"), optStr(s, "member_id"), fieldStr(s, "role"),
           std::to_string(s.value("expires_at", int64_t{0})), fieldStr(s, "created_at")});
  }
  std::optional<json> authSessionByHash(const std::string& hash) override {
    auto rows = query(
        "SELECT id, token_hash, user_id, mess_id, member_id, role, "
        "EXTRACT(EPOCH FROM expires_at)::bigint::text AS expires_at, revoked::text AS revoked, "
        + isoCol("created_at") +
            " FROM mess_auth_sessions WHERE token_hash=$1 LIMIT 1",
        {hash});
    if (rows.empty()) return std::nullopt;
    auto& r = rows[0];
    return json{{"id", r.at("id")}, {"token_hash", r.at("token_hash")},
                {"user_id", r.at("user_id")}, {"mess_id", r.at("mess_id")},
                {"member_id", nullOr(r, "member_id")}, {"role", r.at("role")},
                {"expires_at", std::stoll(r.at("expires_at"))},
                {"revoked", r.at("revoked") == "true"}, {"created_at", r.at("created_at")}};
  }
  void revokeSession(const std::string& token, const std::string& hash) override {
    query("UPDATE mess_auth_sessions SET revoked=TRUE WHERE token_hash=$1", {hash});
    query("UPDATE mess_guest_sessions SET revoked=TRUE WHERE token=$1", {token});
  }

 private:
  using Row = std::map<std::string, std::string>;  // NULLs stored as absent keys
  std::string url_;
  PGconn* conn_ = nullptr;
  std::mutex mu_;

  static std::string isoCol(const std::string& col) {
    return "to_char(" + col +
           " AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') AS " + col;
  }
  static std::optional<std::string> optStr(const json& obj, const char* key) {
    if (!obj.contains(key) || obj[key].is_null()) return std::nullopt;
    std::string s = jsString(obj[key]);
    return s.empty() ? std::nullopt : std::optional<std::string>(s);
  }
  static json nullOr(const Row& r, const std::string& key) {
    auto it = r.find(key);
    return it == r.end() ? json(nullptr) : json(it->second);
  }
  static std::string numParam(const json& v) {
    std::ostringstream oss;
    oss.precision(15);
    oss << jsonNum(v);
    return oss.str();
  }
  static std::string pgArray(const json& arr) {
    std::string out = "{";
    bool first = true;
    if (arr.is_array())
      for (auto& el : arr) {
        if (!first) out += ",";
        first = false;
        out += "\"";
        for (char c : jsString(el)) {
          if (c == '"' || c == '\\') out += '\\';
          out += c;
        }
        out += "\"";
      }
    return out + "}";
  }
  static json parseJsonArray(const Row& r, const std::string& key,
                             const std::vector<std::string>& fallback) {
    auto it = r.find(key);
    if (it == r.end()) return fallback;
    json parsed = json::parse(it->second, nullptr, false);
    return parsed.is_array() ? parsed : json(fallback);
  }
  template <typename F>
  static std::vector<json> mapAll(const std::vector<Row>& rows, F fn) {
    std::vector<json> out;
    for (auto& r : rows) out.push_back(fn(r));
    return out;
  }

  static std::string userSql(const std::string& where) {
    return "SELECT id, email, password_hash, name, mess_id, role, " + isoCol("created_at") +
           " FROM mess_users " + where + " LIMIT 1";
  }
  static json mapUser(const Row& r) {
    return {{"id", r.at("id")}, {"email", r.at("email")},
            {"password_hash", r.at("password_hash")}, {"name", r.at("name")},
            {"mess_id", nullOr(r, "mess_id")}, {"role", r.at("role")},
            {"created_at", r.at("created_at")}};
  }
  static std::string messSql(const std::string& where) {
    return "SELECT id, owner_id, name, address, manager, start_day::text AS start_day, currency, "
           "TRIM(invite_code) AS invite_code, show_invite_to_members::text AS "
           "show_invite_to_members, array_to_json(meal_categories)::text AS meal_categories, "
           "array_to_json(household_categories)::text AS household_categories, " +
           isoCol("created_at") + " FROM messes " + where + " LIMIT 1";
  }
  static json mapMess(const Row& r) {
    return {{"id", r.at("id")}, {"owner_id", r.at("owner_id")}, {"name", r.at("name")},
            {"address", r.count("address") ? r.at("address") : ""},
            {"manager", r.count("manager") ? r.at("manager") : ""},
            {"start_day", std::stoi(r.at("start_day"))},
            {"currency", r.count("currency") ? r.at("currency") : "BDT (৳)"},
            {"invite_code", trim(r.count("invite_code") ? r.at("invite_code") : "")},
            {"show_invite_to_members",
             !r.count("show_invite_to_members") || r.at("show_invite_to_members") == "true"},
            {"meal_categories", parseJsonArray(r, "meal_categories", DEFAULT_MEAL_CATS)},
            {"household_categories",
             parseJsonArray(r, "household_categories", DEFAULT_HOUSE_CATS)},
            {"created_at", r.at("created_at")}};
  }
  static std::string memberSql(const std::string& where) {
    return "SELECT id, mess_id, user_id, role, name, phone, room, joined::text AS joined, "
           "status, tone, " +
           isoCol("created_at") + " FROM mess_members " + where;
  }
  static json mapMember(const Row& r) {
    return {{"id", r.at("id")}, {"mess_id", r.at("mess_id")},
            {"user_id", nullOr(r, "user_id")},
            {"role", r.count("role") ? r.at("role") : "member"}, {"name", r.at("name")},
            {"phone", r.count("phone") ? r.at("phone") : ""},
            {"room", r.count("room") ? r.at("room") : ""},
            {"joined", r.at("joined").substr(0, 10)},
            {"status", r.count("status") ? r.at("status") : "active"},
            {"tone", r.count("tone") ? r.at("tone") : "primary"},
            {"created_at", r.at("created_at")}};
  }
  static std::string expenseSql(const std::string& where) {
    return "SELECT id, mess_id, date::text AS date, type, category, description, "
           "amount::float8::text AS amount, member_id, method, " +
           isoCol("created_at") + " FROM mess_expenses " + where;
  }
  static json mapExpense(const Row& r) {
    return {{"id", r.at("id")}, {"mess_id", r.at("mess_id")},
            {"date", r.at("date").substr(0, 10)},
            {"type", r.count("type") ? r.at("type") : "meal"},
            {"category", r.at("category")},
            {"description", r.count("description") ? r.at("description") : ""},
            {"amount", numJson(std::stod(r.at("amount")))},
            {"member_id", nullOr(r, "member_id")},
            {"method", r.count("method") ? r.at("method") : "Cash"},
            {"created_at", r.at("created_at")}};
  }
  static std::string paymentSql(const std::string& where) {
    return "SELECT id, mess_id, date::text AS date, member_id, amount::float8::text AS amount, "
           "method, kind, reference, " +
           isoCol("created_at") + " FROM payments " + where;
  }
  static json mapPayment(const Row& r) {
    return {{"id", r.at("id")}, {"mess_id", r.at("mess_id")},
            {"date", r.at("date").substr(0, 10)}, {"member_id", r.at("member_id")},
            {"amount", numJson(std::stod(r.at("amount")))},
            {"method", r.count("method") ? r.at("method") : "Cash"},
            {"kind", r.count("kind") ? r.at("kind") : "Deposit"},
            {"reference", r.count("reference") ? r.at("reference") : ""},
            {"created_at", r.at("created_at")}};
  }
  static std::string notifSql(const std::string& where) {
    return "SELECT id, mess_id, sender_id, recipient_id, title, message, type, " +
           isoCol("created_at") + " FROM mess_notifications " + where;
  }
  static json mapNotification(const Row& r) {
    return {{"id", r.at("id")}, {"mess_id", r.at("mess_id")},
            {"sender_id", nullOr(r, "sender_id")},
            {"recipient_id", nullOr(r, "recipient_id")}, {"title", r.at("title")},
            {"message", r.at("message")},
            {"type", r.count("type") ? r.at("type") : "notice"},
            {"created_at", r.at("created_at")}};
  }

  std::vector<Row> query(const std::string& sql,
                         const std::vector<std::optional<std::string>>& params) {
    std::lock_guard<std::mutex> lk(mu_);
    if (PQstatus(conn_) != CONNECTION_OK) PQreset(conn_);
    std::vector<const char*> values;
    values.reserve(params.size());
    for (auto& p : params) values.push_back(p ? p->c_str() : nullptr);
    PGresult* res = PQexecParams(conn_, sql.c_str(), static_cast<int>(params.size()), nullptr,
                                 values.data(), nullptr, nullptr, 0);
    ExecStatusType status = PQresultStatus(res);
    if (status != PGRES_COMMAND_OK && status != PGRES_TUPLES_OK) {
      std::string msg = trim(PQerrorMessage(conn_));
      PQclear(res);
      throw std::runtime_error(msg.empty() ? "Database error" : msg);
    }
    std::vector<Row> rows;
    int nRows = PQntuples(res), nCols = PQnfields(res);
    for (int i = 0; i < nRows; ++i) {
      Row row;
      for (int j = 0; j < nCols; ++j)
        if (!PQgetisnull(res, i, j)) row[PQfname(res, j)] = PQgetvalue(res, i, j);
      rows.push_back(std::move(row));
    }
    PQclear(res);
    return rows;
  }

  void migrate() {
    // Same schema as runMigrations() in src/server/db.ts.
    const char* ddl = R"SQL(
    CREATE TABLE IF NOT EXISTS messes (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      owner_id VARCHAR(64) NOT NULL,
      name VARCHAR(80) NOT NULL,
      address VARCHAR(200) NOT NULL DEFAULT '',
      manager VARCHAR(80) NOT NULL DEFAULT '',
      start_day INT NOT NULL DEFAULT 1 CHECK (start_day BETWEEN 1 AND 28),
      currency VARCHAR(20) NOT NULL DEFAULT 'BDT (৳)',
      invite_code CHAR(6) NOT NULL UNIQUE,
      show_invite_to_members BOOLEAN NOT NULL DEFAULT TRUE,
      meal_categories TEXT[] NOT NULL DEFAULT ARRAY['Rice','Vegetables','Fish & meat','Eggs','Cooking oil','Spices','Other food'],
      household_categories TEXT[] NOT NULL DEFAULT ARRAY['Wi-Fi','Electricity','Gas','Water','Cleaning','Other household'],
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS mess_members (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      user_id VARCHAR(64),
      role VARCHAR(20) NOT NULL DEFAULT 'member' CHECK (role IN ('admin','member')),
      name VARCHAR(80) NOT NULL,
      phone VARCHAR(30) NOT NULL DEFAULT '',
      room VARCHAR(30) NOT NULL DEFAULT '',
      joined DATE NOT NULL DEFAULT CURRENT_DATE,
      status VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active','new','rejected','left')),
      tone VARCHAR(20) NOT NULL DEFAULT 'primary',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mess_members_mess_id ON mess_members(mess_id);
    CREATE TABLE IF NOT EXISTS mess_meals (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) NOT NULL REFERENCES mess_members(id) ON DELETE CASCADE,
      date DATE NOT NULL,
      breakfast NUMERIC NOT NULL DEFAULT 0 CHECK (breakfast >= 0 AND breakfast <= 10),
      lunch NUMERIC NOT NULL DEFAULT 0 CHECK (lunch >= 0 AND lunch <= 10),
      dinner NUMERIC NOT NULL DEFAULT 0 CHECK (dinner >= 0 AND dinner <= 10),
      UNIQUE (mess_id, member_id, date)
    );
    CREATE INDEX IF NOT EXISTS idx_mess_meals_mess_date ON mess_meals(mess_id, date);
    CREATE TABLE IF NOT EXISTS mess_expenses (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      type VARCHAR(20) NOT NULL CHECK (type IN ('meal','household')),
      category VARCHAR(60) NOT NULL,
      description VARCHAR(300) NOT NULL DEFAULT '',
      amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000),
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE SET NULL,
      method VARCHAR(40) NOT NULL DEFAULT 'Cash',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_mess_expenses_mess_date ON mess_expenses(mess_id, date);
    CREATE TABLE IF NOT EXISTS payments (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      date DATE NOT NULL DEFAULT CURRENT_DATE,
      member_id VARCHAR(64) NOT NULL REFERENCES mess_members(id) ON DELETE CASCADE,
      amount NUMERIC NOT NULL CHECK (amount > 0 AND amount < 10000000),
      method VARCHAR(40) NOT NULL DEFAULT 'Cash',
      kind VARCHAR(30) NOT NULL DEFAULT 'Deposit',
      reference VARCHAR(100) NOT NULL DEFAULT '',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_payments_mess_date ON payments(mess_id, date);
    CREATE TABLE IF NOT EXISTS mess_notifications (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      sender_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE SET NULL,
      recipient_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      title VARCHAR(120) NOT NULL,
      message VARCHAR(1000) NOT NULL,
      type VARCHAR(20) NOT NULL DEFAULT 'notice' CHECK (type IN ('notice','reminder','alert','info')),
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_notifications_mess ON mess_notifications(mess_id);
    CREATE TABLE IF NOT EXISTS mess_guest_sessions (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      token VARCHAR(128) NOT NULL UNIQUE,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'guest' CHECK (role IN ('guest','member')),
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_guest_sessions_token ON mess_guest_sessions(token);
    CREATE TABLE IF NOT EXISTS mess_users (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      email VARCHAR(255) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      name VARCHAR(80) NOT NULL,
      mess_id VARCHAR(64) REFERENCES messes(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'admin',
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_users_email ON mess_users(email);
    CREATE TABLE IF NOT EXISTS mess_auth_sessions (
      id VARCHAR(64) PRIMARY KEY DEFAULT gen_random_uuid()::text,
      token_hash VARCHAR(128) NOT NULL UNIQUE,
      user_id VARCHAR(64) NOT NULL,
      mess_id VARCHAR(64) NOT NULL REFERENCES messes(id) ON DELETE CASCADE,
      member_id VARCHAR(64) REFERENCES mess_members(id) ON DELETE CASCADE,
      role VARCHAR(20) NOT NULL DEFAULT 'admin',
      expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
      revoked BOOLEAN NOT NULL DEFAULT FALSE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE INDEX IF NOT EXISTS idx_auth_sessions_token_hash ON mess_auth_sessions(token_hash);
    )SQL";
    PGresult* res = PQexec(conn_, ddl);
    ExecStatusType status = PQresultStatus(res);
    if (status != PGRES_COMMAND_OK && status != PGRES_TUPLES_OK) {
      std::string msg = trim(PQerrorMessage(conn_));
      PQclear(res);
      throw std::runtime_error("Database migration failed: " + msg);
    }
    PQclear(res);
  }
};
#endif  // MESS_WITH_POSTGRES

// ---------------------------------------------------------------------------
// Server-Sent Events hub (equivalent of the TS /api/events stream)
// ---------------------------------------------------------------------------

struct SseListener {
  std::mutex mu;
  std::condition_variable cv;
  std::queue<std::string> queue;
  bool closed = false;
  void push(std::string payload) {
    {
      std::lock_guard<std::mutex> lk(mu);
      if (closed) return;
      queue.push(std::move(payload));
    }
    cv.notify_one();
  }
};
static std::mutex g_sseMu;
static std::map<std::string, std::vector<std::weak_ptr<SseListener>>> g_sseListeners;

static void emitMessEvent(const std::string& messId, const std::string& type) {
  if (messId.empty()) return;
  json payload = {{"type", type}, {"ts", nowEpoch() * 1000}};
  std::string frame = "event: mess-updated\ndata: " + payload.dump() + "\n\n";
  std::lock_guard<std::mutex> lk(g_sseMu);
  auto it = g_sseListeners.find(messId);
  if (it == g_sseListeners.end()) return;
  auto& vec = it->second;
  vec.erase(std::remove_if(vec.begin(), vec.end(),
                           [&](const std::weak_ptr<SseListener>& w) {
                             auto sp = w.lock();
                             if (!sp) return true;
                             sp->push(frame);
                             return false;
                           }),
            vec.end());
}

// ---------------------------------------------------------------------------
// Firebase ID-token verification (admin-only Google sign-in)
// ---------------------------------------------------------------------------

struct FirebaseResult {
  int status = 401;
  std::string error;
  std::string email;
};

static std::mutex g_firebaseMu;
static std::map<std::string, std::string> g_firebaseCerts;  // kid -> PEM
static int64_t g_firebaseCertsExpiry = 0;

// Returns false on fetch failure (caller responds 503).
static bool fetchFirebaseCerts() {
  std::lock_guard<std::mutex> lk(g_firebaseMu);
  if (!g_firebaseCerts.empty() && g_firebaseCertsExpiry > nowEpoch()) return true;
  try {
    httplib::SSLClient cli("www.googleapis.com");
    cli.set_connection_timeout(5);
    cli.set_read_timeout(10);
    // Honor HTTPS_PROXY (some hosts require an egress proxy; Render doesn't).
    std::string proxy = envOr("HTTPS_PROXY");
    if (proxy.empty()) proxy = envOr("https_proxy");
    std::smatch pm;
    if (std::regex_match(proxy, pm,
                         std::regex(R"(^https?://(?:([^:@/]+)(?::([^@/]*))?@)?([^:/]+)(?::(\d+))?/?$)"))) {
      int proxyPort = pm[4].matched ? std::stoi(pm[4].str()) : 3128;
      cli.set_proxy(pm[3].str(), proxyPort);
      if (pm[1].matched)
        cli.set_proxy_basic_auth(urlDecode(pm[1].str()),
                                 pm[2].matched ? urlDecode(pm[2].str()) : "");
    }
    auto res = cli.Get("/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com");
    if (!res || res->status != 200) return false;
    json body = json::parse(res->body, nullptr, false);
    if (!body.is_object() || body.empty()) return false;
    std::map<std::string, std::string> certs;
    for (auto& [kid, pem] : body.items())
      if (pem.is_string()) certs[kid] = pem.get<std::string>();
    if (certs.empty()) return false;
    int64_t ttl = 3600;
    std::string cacheControl = res->get_header_value("Cache-Control");
    std::smatch m;
    if (std::regex_search(cacheControl, m, std::regex(R"(max-age=(\d+))")))
      ttl = std::stoll(m[1].str());
    g_firebaseCerts = std::move(certs);
    g_firebaseCertsExpiry = nowEpoch() + ttl;
    return true;
  } catch (...) {
    return false;
  }
}

static bool verifyRs256(const std::string& signingInput, const std::string& signature,
                        const std::string& pem) {
  BIO* bio = BIO_new_mem_buf(pem.data(), static_cast<int>(pem.size()));
  if (!bio) return false;
  X509* cert = PEM_read_bio_X509(bio, nullptr, nullptr, nullptr);
  BIO_free(bio);
  if (!cert) return false;
  EVP_PKEY* key = X509_get_pubkey(cert);
  X509_free(cert);
  if (!key) return false;
  EVP_MD_CTX* ctx = EVP_MD_CTX_new();
  bool ok = ctx && EVP_DigestVerifyInit(ctx, nullptr, EVP_sha256(), nullptr, key) == 1 &&
            EVP_DigestVerifyUpdate(ctx, signingInput.data(), signingInput.size()) == 1 &&
            EVP_DigestVerifyFinal(
                ctx, reinterpret_cast<const unsigned char*>(signature.data()),
                signature.size()) == 1;
  if (ctx) EVP_MD_CTX_free(ctx);
  EVP_PKEY_free(key);
  return ok;
}

static FirebaseResult verifyFirebaseIdToken(const std::string& idToken,
                                            const std::string& projectId) {
  FirebaseResult out;
  size_t p1 = idToken.find('.'), p2 =
      p1 == std::string::npos ? std::string::npos : idToken.find('.', p1 + 1);
  if (p1 == std::string::npos || p2 == std::string::npos ||
      idToken.find('.', p2 + 1) != std::string::npos) {
    out.error = "Invalid Firebase ID token";
    return out;
  }
  auto headerRaw = base64UrlDecode(idToken.substr(0, p1));
  auto payloadRaw = base64UrlDecode(idToken.substr(p1 + 1, p2 - p1 - 1));
  auto signature = base64UrlDecode(idToken.substr(p2 + 1));
  if (!headerRaw || !payloadRaw || !signature) {
    out.error = "Invalid Firebase ID token";
    return out;
  }
  json header = json::parse(*headerRaw, nullptr, false);
  json claims = json::parse(*payloadRaw, nullptr, false);
  if (!header.is_object() || !claims.is_object() || fieldStr(header, "alg") != "RS256") {
    out.error = "Invalid Firebase ID token";
    return out;
  }
  std::string kid = fieldStr(header, "kid");
  if (!fetchFirebaseCerts()) {
    out.status = 503;
    out.error = "Could not fetch Google signing keys. Please try again.";
    return out;
  }
  std::string pem;
  {
    std::lock_guard<std::mutex> lk(g_firebaseMu);
    auto it = g_firebaseCerts.find(kid);
    if (it != g_firebaseCerts.end()) pem = it->second;
  }
  if (pem.empty() ||
      !verifyRs256(idToken.substr(0, p2), *signature, pem)) {
    out.error = "Invalid Firebase ID token signature";
    return out;
  }
  int64_t now = nowEpoch();
  int64_t exp = claims.contains("exp") && claims["exp"].is_number()
                    ? claims["exp"].get<int64_t>() : 0;
  int64_t iat = claims.contains("iat") && claims["iat"].is_number()
                    ? claims["iat"].get<int64_t>() : 0;
  if (fieldStr(claims, "aud") != projectId ||
      fieldStr(claims, "iss") != "https://securetoken.google.com/" + projectId ||
      fieldStr(claims, "sub").empty() || exp <= now || iat <= 0 || iat > now + 300) {
    out.error = "Invalid or expired Firebase ID token";
    return out;
  }
  std::string email = toLower(trim(fieldStr(claims, "email")));
  bool verified = claims.contains("email_verified") && claims["email_verified"].is_boolean() &&
                  claims["email_verified"].get<bool>();
  if (email.empty() || !verified) {
    out.error = "Google account email is not verified";
    return out;
  }
  out.status = 200;
  out.email = email;
  return out;
}

// ---------------------------------------------------------------------------
// HTTP helpers
// ---------------------------------------------------------------------------

static Store* g_store = nullptr;
static std::chrono::steady_clock::time_point g_startedAt = std::chrono::steady_clock::now();

static bool originAllowed(const httplib::Request& req, const std::string& origin) {
  // Same-origin (as in TS, where origin === request origin).
  std::string host = req.get_header_value("Host");
  if (!host.empty() && (origin == "http://" + host || origin == "https://" + host)) return true;
  std::string allowed = envOr("CORS_ALLOWED_ORIGINS");
  std::stringstream ss(allowed);
  std::string item;
  while (std::getline(ss, item, ','))
    if (trim(item) == origin) return true;
  // Local development origins, as in TS.
  if (origin.rfind("http://localhost:", 0) == 0 || origin.rfind("http://127.0.0.1:", 0) == 0)
    return true;
  return false;
}
static void applyCors(const httplib::Request& req, httplib::Response& res) {
  res.set_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS, PATCH");
  res.set_header("Access-Control-Allow-Headers",
                 "Content-Type, Authorization, X-Guest-Token, X-Requested-With, Accept");
  res.set_header("Access-Control-Max-Age", "86400");
  res.set_header("Vary", "Origin");
  std::string origin = req.get_header_value("Origin");
  if (!origin.empty() && originAllowed(req, origin)) {
    res.set_header("Access-Control-Allow-Origin", origin);
    res.set_header("Access-Control-Allow-Credentials", "true");
  }
}
static void securityHeaders(httplib::Response& res) {
  res.set_header("X-Content-Type-Options", "nosniff");
  res.set_header("X-Frame-Options", "DENY");
  res.set_header("Referrer-Policy", "no-referrer");
}
static void sendJson(const httplib::Request& req, httplib::Response& res, const json& body,
                     int status = 200) {
  res.status = status;
  res.set_content(body.dump(), "application/json; charset=utf-8");
  res.set_header("Cache-Control", "no-store, no-cache, must-revalidate");
  applyCors(req, res);
  securityHeaders(res);
}
static void sendError(const httplib::Request& req, httplib::Response& res,
                      const std::string& message, int status = 400) {
  sendJson(req, res, json{{"error", message}}, status);
}
static std::optional<json> readJsonBody(const httplib::Request& req) {
  json parsed = json::parse(req.body, nullptr, false);
  if (parsed.is_discarded() || !parsed.is_object()) return std::nullopt;
  return parsed;
}
static json readJsonAny(const httplib::Request& req) {
  json parsed = json::parse(req.body, nullptr, false);
  return parsed.is_discarded() ? json(nullptr) : parsed;
}
static std::optional<std::string> extractToken(const httplib::Request& req,
                                               bool allowQueryToken = false) {
  std::string auth = req.get_header_value("Authorization");
  if (auth.rfind("Bearer ", 0) == 0) {
    std::string t = trim(auth.substr(7));
    if (!t.empty()) return t;
  }
  std::string guest = trim(req.get_header_value("X-Guest-Token"));
  if (!guest.empty()) return guest;
  if (allowQueryToken && req.has_param("token")) {
    std::string q = trim(req.get_param_value("token"));
    if (!q.empty()) return q;
  }
  return std::nullopt;
}
static const std::set<std::string> GOOGLE_EXCHANGE_ROLES = {"google_exchange",
                                                            "google_exchange_new"};
static std::optional<Claims> authenticateToken(const std::string& token) {
  auto session = g_store->authSessionByHash(sha256Hex(token));
  if (session) {
    int64_t now = nowEpoch();
    // One-time Google exchange codes are not API credentials.
    if (session->value("revoked", false) ||
        session->value("expires_at", int64_t{0}) <= now ||
        GOOGLE_EXCHANGE_ROLES.count(fieldStr(*session, "role")))
      return std::nullopt;
    Claims c;
    c.userId = fieldStr(*session, "user_id");
    c.role = fieldStr(*session, "role");
    c.messId = fieldStr(*session, "mess_id");
    if (session->contains("member_id") && (*session)["member_id"].is_string())
      c.memberId = (*session)["member_id"].get<std::string>();
    c.issuedAt = now;
    c.expiresAt = session->value("expires_at", int64_t{0});
    return c;
  }
  if (auto jwt = verifyJwt(token)) return jwt;
  auto guest = g_store->guestSession(token);
  if (guest) {
    Claims c;
    c.userId = fieldStr(*guest, "token");
    c.role = fieldStr(*guest, "role");
    c.messId = fieldStr(*guest, "mess_id");
    if (guest->contains("member_id") && (*guest)["member_id"].is_string())
      c.memberId = (*guest)["member_id"].get<std::string>();
    c.issuedAt = nowEpoch();
    c.expiresAt = guest->value("expires_at", int64_t{0});
    return c;
  }
  return std::nullopt;
}
static std::optional<Claims> authenticate(const httplib::Request& req,
                                          bool allowQueryToken = false) {
  auto token = extractToken(req, allowQueryToken);
  if (!token) return std::nullopt;
  return authenticateToken(*token);
}

struct SummaryData {
  std::vector<json> members, meals, expenses, payments;
  double rate = 0, sharedPerActive = 0;
  json summary;
};
static SummaryData computeSummary(const std::string& messId, const std::string& month) {
  SummaryData d;
  d.members = g_store->members(messId);
  d.meals = g_store->meals(messId, month);
  d.expenses = g_store->expenses(messId, month);
  d.payments = g_store->payments(messId, month);
  double food = 0, household = 0, totalMeals = 0, deposits = 0;
  for (auto& e : d.expenses) {
    if (fieldStr(e, "type") == "meal") food += jsonNum(e.value("amount", json(0)));
    if (fieldStr(e, "type") == "household") household += jsonNum(e.value("amount", json(0)));
  }
  for (auto& m : d.meals)
    totalMeals += jsonNum(m.value("breakfast", json(0))) + jsonNum(m.value("lunch", json(0))) +
                  jsonNum(m.value("dinner", json(0)));
  for (auto& p : d.payments) deposits += jsonNum(p.value("amount", json(0)));
  int active = 0;
  for (auto& m : d.members)
    if (fieldStr(m, "status") == "active") ++active;
  d.rate = totalMeals > 0 ? food / totalMeals : 0;
  d.sharedPerActive = active > 0 ? household / active : 0;
  d.summary = {{"food", numJson(food)},
               {"household", numJson(household)},
               {"total_meals", numJson(totalMeals)},
               {"deposits", numJson(deposits)},
               {"active_members", active}};
  return d;
}
static std::vector<json> buildLedger(const SummaryData& d) {
  std::vector<json> ledger;
  for (auto& m : d.members) {
    double mealCount = 0, paid = 0;
    for (auto& x : d.meals)
      if (fieldStr(x, "member_id") == fieldStr(m, "id"))
        mealCount += jsonNum(x.value("breakfast", json(0))) +
                     jsonNum(x.value("lunch", json(0))) + jsonNum(x.value("dinner", json(0)));
    for (auto& p : d.payments)
      if (fieldStr(p, "member_id") == fieldStr(m, "id"))
        paid += jsonNum(p.value("amount", json(0)));
    double share = fieldStr(m, "status") == "active" ? d.sharedPerActive : 0;
    double mealCost = mealCount * d.rate;
    double due = mealCost + share;
    json row = m;
    row["meals"] = numJson(mealCount);
    row["deposits"] = numJson(paid);
    row["shared"] = numJson(share);
    row["mealCost"] = numJson(mealCost);
    row["due"] = numJson(due);
    row["balance"] = numJson(paid - due);
    ledger.push_back(row);
  }
  return ledger;
}
static json buildWorkspacePayload(const json& mess, const std::string& month,
                                  const std::optional<Claims>& claims) {
  SummaryData data = computeSummary(fieldStr(mess, "id"), month);
  bool isAdmin = claims && claims->role == "admin" && claims->messId == fieldStr(mess, "id");
  bool isGuestMember = !isAdmin && claims && claims->messId == fieldStr(mess, "id");
  std::optional<std::string> myMemberId = claims ? claims->memberId : std::nullopt;
  auto notifications = g_store->notifications(fieldStr(mess, "id"), myMemberId, isAdmin);
  json visibleMess = mess;
  if (!isAdmin && !mess.value("show_invite_to_members", true))
    visibleMess["invite_code"] = "";
  json members = json::array();
  for (auto& m : data.members) {
    json member = m;
    if (!isAdmin && !(myMemberId && fieldStr(m, "id") == *myMemberId)) member["phone"] = "";
    members.push_back(member);
  }
  auto toArray = [](const std::vector<json>& v) {
    json arr = json::array();
    for (auto& item : v) arr.push_back(item);
    return arr;
  };
  json payload;
  payload["mess"] = visibleMess;
  payload["members"] = members;
  payload["meals"] = toArray(data.meals);
  payload["expenses"] = toArray(data.expenses);
  payload["payments"] = toArray(data.payments);
  payload["summary"] = data.summary;
  payload["notifications"] = toArray(notifications);
  payload["isAdmin"] = isAdmin;
  payload["isGuestMember"] = isGuestMember;
  payload["own"] = myMemberId ? json(*myMemberId) : json(nullptr);
  payload["myMemberId"] = myMemberId ? json(*myMemberId) : json(nullptr);
  if (isGuestMember)
    payload["userId"] = myMemberId ? json(*myMemberId) : json(nullptr);
  else if (claims)
    payload["userId"] = claims->userId;
  else
    payload["userId"] = myMemberId ? json(*myMemberId) : json(nullptr);
  return payload;
}
// Issue a JWT + auth-session row exactly like the TS login/register flow.
static std::string issueSession(const std::string& userId, const std::string& role,
                                const std::string& messId,
                                const std::optional<std::string>& memberId) {
  std::string token = createJwt(userId, role, messId, memberId);
  g_store->createAuthSession(
      {{"id", generateUuid()},
       {"token_hash", sha256Hex(token)},
       {"user_id", userId},
       {"mess_id", messId},
       {"member_id", memberId ? json(*memberId) : json(nullptr)},
       {"role", role},
       {"expires_at", nowEpoch() + 30 * 24 * 3600},
       {"revoked", false},
       {"created_at", isoNow()}});
  return token;
}
static std::string freshInviteCode() {
  for (int i = 0; i < 50; ++i) {
    std::string code = generateInviteCode();
    if (!g_store->messByInviteCode(code)) return code;
  }
  return generateInviteCode();
}
static std::string monthParam(const httplib::Request& req) {
  std::string raw = req.has_param("month") ? req.get_param_value("month") : "";
  return isValidMonth(raw) ? raw : currentMonth();
}

// ---------------------------------------------------------------------------
// Router (mirrors handleApiRequest in api-router.ts)
// ---------------------------------------------------------------------------

static void handleApi(const httplib::Request& req, httplib::Response& res) {
  std::string pathname = req.path;
  while (pathname.size() > 1 && pathname.back() == '/') pathname.pop_back();
  const std::string method = req.method;
  try {
    if (method == "OPTIONS") {
      res.status = 204;
      applyCors(req, res);
      securityHeaders(res);
      return;
    }

    // 0. Health check (HEAD too: uptime monitors ping with HEAD)
    if (pathname == "/api/health" && (method == "GET" || method == "HEAD")) {
      if (method == "HEAD") {
        res.status = 200;
        res.set_header("Cache-Control", "no-store, no-cache, must-revalidate");
        applyCors(req, res);
        securityHeaders(res);
        return;
      }
      int64_t uptime = std::chrono::duration_cast<std::chrono::seconds>(
                           std::chrono::steady_clock::now() - g_startedAt)
                           .count();
      sendJson(req, res,
               {{"status", "ok"},
                {"service", "Shared Table Ledger API"},
                {"framework", "C++17 / cpp-httplib"},
                {"version", "2.0.0"},
                {"database", g_store->isPostgres() ? "postgresql" : "standalone"},
                {"uptime_seconds", uptime}});
      return;
    }

    // 1. Auth: Register Admin
    if ((pathname == "/api/auth/register" || pathname == "/api/auth/register-admin") &&
        method == "POST") {
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string email = toLower(trim(fieldStr(*body, "email")));
      std::string password = fieldStr(*body, "password");
      std::string name = trim(fieldStr(*body, "name"));
      std::string messName = trim(fieldStr(*body, "messName"));
      if (messName.empty()) messName = "My Mess";
      std::string currency = trim(fieldStr(*body, "currency"));
      if (currency.empty()) currency = "BDT (৳)";
      if (email.empty() || password.empty() || name.empty())
        return sendError(req, res, "Please fill in all required fields", 400);
      if (utf8Len(password) < 6)
        return sendError(req, res, "Password must be at least 6 characters", 400);
      if (utf8Len(messName) < 2 || utf8Len(messName) > 80)
        return sendError(req, res, "Mess name must be between 2 and 80 characters.", 400);
      if (g_store->userByEmail(email))
        return sendError(req, res, "An account with this email already exists.", 400);

      std::string userId = generateUuid(), messId = generateUuid(), memberId = generateUuid();
      std::string code = freshInviteCode();
      std::string nowDate = currentDate(), nowIso = isoNow();
      g_store->createMess({{"id", messId},
                           {"owner_id", userId},
                           {"name", messName},
                           {"address", ""},
                           {"manager", name},
                           {"start_day", 1},
                           {"currency", currency},
                           {"invite_code", code},
                           {"show_invite_to_members", true},
                           {"created_at", nowIso}});
      g_store->addMember({{"id", memberId},
                          {"mess_id", messId},
                          {"user_id", userId},
                          {"role", "admin"},
                          {"name", name},
                          {"phone", ""},
                          {"room", "A-1"},
                          {"joined", nowDate},
                          {"status", "active"},
                          {"tone", "primary"},
                          {"created_at", nowIso}});
      g_store->createUser({{"id", userId},
                           {"email", email},
                           {"password_hash", hashPassword(password)},
                           {"name", name},
                           {"mess_id", messId},
                           {"role", "admin"},
                           {"created_at", nowIso}});
      std::string token = issueSession(userId, "admin", messId, memberId);
      sendJson(req, res,
               {{"success", true}, {"userId", userId}, {"email", email}, {"name", name},
                {"messId", messId}, {"role", "admin"}, {"memberId", memberId},
                {"token", token}, {"inviteCode", code}, {"createdAt", nowDate}});
      return;
    }

    // 2. Auth: Login
    if (pathname == "/api/auth/login" && method == "POST") {
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string email = toLower(trim(fieldStr(*body, "email")));
      std::string password = fieldStr(*body, "password");
      if (email.empty() || password.empty())
        return sendError(req, res, "Email and password are required", 400);
      auto user = g_store->userByEmail(email);
      if (!user || !verifyPassword(password, fieldStr(*user, "password_hash")))
        return sendError(req, res, "Invalid email or password", 401);
      auto mess = g_store->messById(fieldStr(*user, "mess_id"));
      std::optional<std::string> memberId;
      for (auto& m : g_store->members(fieldStr(*user, "mess_id")))
        if (fieldStr(m, "user_id") == fieldStr(*user, "id") || fieldStr(m, "role") == "admin") {
          memberId = fieldStr(m, "id");
          break;
        }
      std::string token = issueSession(fieldStr(*user, "id"), fieldStr(*user, "role"),
                                       fieldStr(*user, "mess_id"), memberId);
      sendJson(req, res,
               {{"userId", fieldStr(*user, "id")},
                {"email", fieldStr(*user, "email")},
                {"name", fieldStr(*user, "name")},
                {"messId", fieldStr(*user, "mess_id")},
                {"role", fieldStr(*user, "role")},
                {"memberId", memberId ? json(*memberId) : json(nullptr)},
                {"token", token},
                {"inviteCode", mess ? fieldStr(*mess, "invite_code") : ""},
                {"createdAt", fieldStr(*user, "created_at")}});
      return;
    }

    // 2b. Auth: Logout (revoke active token)
    if (pathname == "/api/auth/logout" && method == "POST") {
      if (auto token = extractToken(req)) g_store->revokeSession(*token, sha256Hex(*token));
      sendJson(req, res, {{"success", true}});
      return;
    }

    // 2c. Auth: Google Sign-In status. In this backend Google sign-in is
    // Firebase-based, so "configured" reflects FIREBASE_PROJECT_ID.
    if (pathname == "/api/auth/google/status" && method == "GET") {
      sendJson(req, res, {{"configured", !trim(envOr("FIREBASE_PROJECT_ID")).empty()}});
      return;
    }

    // 2d. Auth: Firebase Google sign-in, existing admins only. Never
    // auto-creates an account; unknown emails and non-admins get 403.
    if (pathname == "/api/auth/google/firebase" && method == "POST") {
      std::string projectId = trim(envOr("FIREBASE_PROJECT_ID"));
      if (projectId.empty())
        return sendError(req, res,
                         "Firebase Google sign-in is not configured on this server.", 503);
      auto body = readJsonBody(req);
      std::string idToken = body ? trim(fieldStr(*body, "idToken")) : "";
      if (idToken.empty()) return sendError(req, res, "Missing Firebase ID token", 400);
      FirebaseResult verified = verifyFirebaseIdToken(idToken, projectId);
      if (verified.status != 200) return sendError(req, res, verified.error, verified.status);
      auto user = g_store->userByEmail(verified.email);
      if (!user || fieldStr(*user, "role") != "admin")
        return sendError(req, res,
                         "This Google account is not registered as a mess admin. "
                         "Sign in with your email and password, or ask the mess admin "
                         "for an invitation.",
                         403);
      auto mess = g_store->messById(fieldStr(*user, "mess_id"));
      std::optional<std::string> memberId;
      for (auto& m : g_store->members(fieldStr(*user, "mess_id")))
        if (fieldStr(m, "user_id") == fieldStr(*user, "id") || fieldStr(m, "role") == "admin") {
          memberId = fieldStr(m, "id");
          break;
        }
      std::string token = issueSession(fieldStr(*user, "id"), fieldStr(*user, "role"),
                                       fieldStr(*user, "mess_id"), memberId);
      sendJson(req, res,
               {{"userId", fieldStr(*user, "id")},
                {"email", fieldStr(*user, "email")},
                {"name", fieldStr(*user, "name")},
                {"messId", fieldStr(*user, "mess_id")},
                {"role", fieldStr(*user, "role")},
                {"memberId", memberId ? json(*memberId) : json(nullptr)},
                {"token", token},
                {"inviteCode", mess ? fieldStr(*mess, "invite_code") : ""},
                {"createdAt", fieldStr(*user, "created_at")}});
      return;
    }

    // Legacy OAuth redirect flow endpoints are retired in this backend.
    if ((pathname == "/api/auth/google" && method == "GET") ||
        (pathname == "/api/auth/google/callback" && method == "GET") ||
        (pathname == "/api/auth/google/exchange" && method == "POST")) {
      return sendError(req, res,
                       "Google sign-in has moved: use POST /api/auth/google/firebase "
                       "with a Firebase ID token.",
                       410);
    }

    // 3. Auth: Create Guest/Member Session
    if ((pathname == "/api/auth/guest-session" || pathname == "/api/guest/session") &&
        method == "POST") {
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string code = trim(fieldStr(*body, "code"));
      if (!std::regex_match(code, std::regex(R"(^\d{6}$)")))
        return sendError(req, res, "Invitation code must be exactly 6 numeric digits.", 400);
      auto mess = g_store->messByInviteCode(code);
      if (!mess)
        return sendError(req, res,
                         "This invitation code is invalid or expired. Ask the mess admin "
                         "for the current code.",
                         404);
      std::string messId = fieldStr(*mess, "id");
      std::optional<std::string> resolvedMemberId;
      if (body->contains("memberId") && (*body)["memberId"].is_string()) {
        std::string raw = trim((*body)["memberId"].get<std::string>());
        if (!raw.empty() && raw != "new") resolvedMemberId = raw;
      }
      std::string name = body->contains("name") && (*body)["name"].is_string()
                             ? trim((*body)["name"].get<std::string>())
                             : "";
      std::string phone = body->contains("phone") && (*body)["phone"].is_string()
                              ? utf8Slice(trim((*body)["phone"].get<std::string>()), 30)
                              : "";
      std::string room = "Unassigned";
      if (body->contains("room") && (*body)["room"].is_string() &&
          !trim((*body)["room"].get<std::string>()).empty())
        room = utf8Slice(trim((*body)["room"].get<std::string>()), 30);

      if (resolvedMemberId) {
        auto existing = g_store->memberById(*resolvedMemberId);
        if (!existing || fieldStr(*existing, "mess_id") != messId ||
            fieldStr(*existing, "role") != "member" ||
            fieldStr(*existing, "status") == "left" ||
            fieldStr(*existing, "status") == "rejected") {
          if (!name.empty()) {
            resolvedMemberId = std::nullopt;
          } else {
            return sendError(req, res,
                             "This member invitation is no longer available. Ask the "
                             "mess admin for a current invitation.",
                             404);
          }
        }
      }
      if (!resolvedMemberId && !name.empty()) {
        if (utf8Len(name) < 1 || utf8Len(name) > 80)
          return sendError(req, res, "Member name must be between 1 and 80 characters.", 400);
        auto currentMembers = g_store->members(messId);
        std::string normalizedName = toLower(name);
        std::string normalizedPhone =
            std::regex_replace(phone, std::regex(R"(\s+)"), "");
        std::optional<json> existingMatch;
        for (auto& m : currentMembers) {
          if (fieldStr(m, "role") != "member" || fieldStr(m, "status") == "left" ||
              fieldStr(m, "status") == "rejected")
            continue;
          if (toLower(trim(fieldStr(m, "name"))) != normalizedName) continue;
          std::string existingPhone =
              std::regex_replace(fieldStr(m, "phone"), std::regex(R"(\s+)"), "");
          if (!normalizedPhone.empty() && !existingPhone.empty()) {
            if (normalizedPhone == existingPhone) { existingMatch = m; break; }
            continue;
          }
          existingMatch = m;
          break;
        }
        if (existingMatch) {
          resolvedMemberId = fieldStr(*existingMatch, "id");
        } else {
          static const char* tones[] = {"mint", "peach", "lime", "cyan"};
          std::string tone = tones[currentMembers.size() % 4];
          std::string newId = generateUuid();
          g_store->addMember({{"id", newId},
                              {"mess_id", messId},
                              {"user_id", nullptr},
                              {"role", "member"},
                              {"name", name},
                              {"phone", phone},
                              {"room", room},
                              {"joined", currentDate()},
                              {"status", "new"},
                              {"tone", tone},
                              {"created_at", isoNow()}});
          resolvedMemberId = newId;
          g_store->addNotification({{"id", generateUuid()},
                                    {"mess_id", messId},
                                    {"sender_id", newId},
                                    {"recipient_id", nullptr},
                                    {"title", "New Member Joined"},
                                    {"message", name + " joined the mess via invite link."},
                                    {"type", "notice"},
                                    {"created_at", isoNow()}});
          emitMessEvent(messId, "member-joined");
        }
      }
      int64_t expiresAt = nowEpoch() + 365 * 24 * 3600;
      std::string guestToken = "gst_" + generateSecureToken(24);
      std::string role = resolvedMemberId ? "member" : "guest";
      g_store->createGuestSession(
          {{"id", generateUuid()},
           {"token", guestToken},
           {"mess_id", messId},
           {"member_id", resolvedMemberId ? json(*resolvedMemberId) : json(nullptr)},
           {"role", role},
           {"expires_at", expiresAt},
           {"revoked", false},
           {"created_at", isoNow()}});
      sendJson(req, res,
               {{"token", guestToken},
                {"mess_id", messId},
                {"member_id", resolvedMemberId ? json(*resolvedMemberId) : json(nullptr)},
                {"role", role},
                {"expires_at", expiresAt}});
      return;
    }

    // 4. Public Invite Preview
    {
      std::smatch m;
      bool isPreview =
          std::regex_match(pathname, m, std::regex(R"(^/api/workspace/preview/([^/]+)$)")) ||
          std::regex_match(pathname, m, std::regex(R"(^/api/invites?/([^/]+)$)"));
      if (isPreview && method == "GET") {
        std::string code = trim(urlDecode(m[1].str()));
        if (!std::regex_match(code, std::regex(R"(^\d{6}$)")))
          return sendError(req, res, "Invitation code must be exactly 6 numeric digits.", 400);
        auto mess = g_store->messByInviteCode(code);
        if (!mess)
          return sendError(req, res,
                           "No mess found for that invitation code. It may be invalid, "
                           "expired, or replaced by a newer code.",
                           404);
        json members = json::array();
        for (auto& member : g_store->members(fieldStr(*mess, "id"))) {
          if (fieldStr(member, "status") == "left" || fieldStr(member, "status") == "rejected")
            continue;
          members.push_back({{"id", fieldStr(member, "id")},
                             {"name", fieldStr(member, "name")},
                             {"room", fieldStr(member, "room")},
                             {"tone", fieldStr(member, "tone")},
                             {"role", fieldStr(member, "role")},
                             {"status", fieldStr(member, "status")}});
        }
        sendJson(req, res,
                 {{"id", fieldStr(*mess, "id")},
                  {"name", fieldStr(*mess, "name")},
                  {"manager", fieldStr(*mess, "manager")},
                  {"address", fieldStr(*mess, "address")},
                  {"currency", fieldStr(*mess, "currency")},
                  {"members", members}});
        return;
      }
    }

    // 5. Public/Token Workspace by Code
    if (pathname == "/api/workspace/by-code" && method == "POST") {
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string code = trim(fieldStr(*body, "code"));
      std::string rawMonth = fieldStr(*body, "month");
      std::string month = isValidMonth(rawMonth) ? rawMonth : currentMonth();
      if (!std::regex_match(code, std::regex(R"(^\d{6}$)")))
        return sendError(req, res, "Invitation code must be exactly 6 numeric digits.", 400);
      auto mess = g_store->messByInviteCode(code);
      if (!mess) return sendError(req, res, "Mess not found with provided code", 404);
      std::optional<Claims> claims;
      if (body->contains("token") && (*body)["token"].is_string() &&
          !trim((*body)["token"].get<std::string>()).empty())
        claims = authenticateToken(trim((*body)["token"].get<std::string>()));
      else
        claims = authenticate(req);
      sendJson(req, res, buildWorkspacePayload(*mess, month, claims));
      return;
    }

    // All routes below require authentication
    auto claims = authenticate(req, pathname == "/api/events" && method == "GET");
    if (!claims)
      return sendError(req, res, "Unauthorized: Missing or invalid authentication token", 401);
    auto messOpt = g_store->messById(claims->messId);
    if (!messOpt) return sendError(req, res, "Mess not found", 404);
    json mess = *messOpt;
    const std::string messId = fieldStr(mess, "id");
    const bool isAdmin = claims->role == "admin";

    // 5b. Real-time Server-Sent Events stream
    if (pathname == "/api/events" && method == "GET") {
      auto listener = std::make_shared<SseListener>();
      {
        std::lock_guard<std::mutex> lk(g_sseMu);
        g_sseListeners[messId].push_back(listener);
      }
      json connected = {{"messId", messId}, {"ts", nowEpoch() * 1000}};
      listener->push("event: connected\ndata: " + connected.dump() + "\n\n");
      res.status = 200;
      applyCors(req, res);
      securityHeaders(res);
      res.set_header("Cache-Control", "no-cache, no-transform");
      res.set_header("Connection", "keep-alive");
      res.set_header("X-Accel-Buffering", "no");
      res.set_chunked_content_provider(
          "text/event-stream; charset=utf-8",
          [listener](size_t, httplib::DataSink& sink) {
            std::string frame;
            {
              std::unique_lock<std::mutex> lk(listener->mu);
              if (!listener->cv.wait_for(lk, std::chrono::seconds(25), [&] {
                    return listener->closed || !listener->queue.empty();
                  })) {
                frame = ": keepalive\n\n";
              } else {
                if (listener->closed && listener->queue.empty()) {
                  sink.done();
                  return false;
                }
                frame = listener->queue.front();
                listener->queue.pop();
              }
            }
            return sink.write(frame.data(), frame.size());
          },
          [listener](bool) {
            std::lock_guard<std::mutex> lk(listener->mu);
            listener->closed = true;
            listener->cv.notify_all();
          });
      return;
    }

    // 6. Auth: /api/auth/me
    if (pathname == "/api/auth/me" && method == "GET") {
      json out = {{"id", claims->userId}, {"role", claims->role}, {"mess_id", claims->messId}};
      if (claims->memberId) out["member_id"] = *claims->memberId;
      if (auto user = g_store->userById(claims->userId)) {
        out["email"] = fieldStr(*user, "email");
        out["name"] = fieldStr(*user, "name");
      }
      sendJson(req, res, out);
      return;
    }

    // 7. Workspace
    if (pathname == "/api/workspace" && method == "GET") {
      sendJson(req, res, buildWorkspacePayload(mess, monthParam(req), claims));
      return;
    }

    // 8. Members
    if (pathname == "/api/members" && method == "GET") {
      json out = json::array();
      for (auto& m : g_store->members(messId)) {
        json member = m;
        if (!isAdmin && !(claims->memberId && fieldStr(m, "id") == *claims->memberId))
          member["phone"] = "";
        out.push_back(member);
      }
      sendJson(req, res, out);
      return;
    }
    if (pathname == "/api/members" && method == "POST") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string name = trim(fieldStr(*body, "name"));
      if (utf8Len(name) < 1 || utf8Len(name) > 80)
        return sendError(req, res, "Member name must be between 1 and 80 characters.", 400);
      std::string phone = utf8Slice(trim(fieldStr(*body, "phone")), 30);
      std::string room = utf8Slice(trim(fieldStr(*body, "room")), 30);
      auto currentMembers = g_store->members(messId);
      static const char* tones[] = {"mint", "peach", "lime", "cyan"};
      std::string tone = fieldStr(*body, "tone");
      if (tone.empty()) tone = tones[currentMembers.size() % 4];
      std::string id = generateUuid();
      g_store->addMember({{"id", id},
                          {"mess_id", messId},
                          {"user_id", nullptr},
                          {"role", "member"},
                          {"name", name},
                          {"phone", phone},
                          {"room", room},
                          {"joined", currentDate()},
                          {"status", "active"},
                          {"tone", tone},
                          {"created_at", isoNow()}});
      emitMessEvent(messId, "member-added");
      sendJson(req, res, {{"success", true}, {"id", id}});
      return;
    }
    {
      std::smatch m;
      if (std::regex_match(pathname, m, std::regex(R"(^/api/members/([^/]+)/status$)")) &&
          method == "PUT") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string memberId = urlDecode(m[1].str());
        auto body = readJsonBody(req);
        std::string status = body ? fieldStr(*body, "status") : "";
        if (status != "active" && status != "new" && status != "left" && status != "rejected")
          return sendError(req, res,
                           "Member status must be 'active', 'new', 'rejected', or 'left'.", 400);
        auto target = g_store->memberById(memberId);
        if (!target || fieldStr(*target, "mess_id") != messId)
          return sendError(req, res, "Member not found in your mess", 404);
        g_store->updateMemberStatus(memberId, status);
        if (status == "active" && fieldStr(*target, "status") != "active") {
          g_store->addNotification(
              {{"id", generateUuid()},
               {"mess_id", messId},
               {"sender_id", claims->memberId ? json(*claims->memberId) : json(nullptr)},
               {"recipient_id", fieldStr(*target, "id")},
               {"title", "Membership approved"},
               {"message", fieldStr(*target, "name") + " has been verified by the mess admin."},
               {"type", "info"},
               {"created_at", isoNow()}});
        }
        emitMessEvent(messId, "member-status-updated");
        sendJson(req, res, {{"success", true}});
        return;
      }
      if (std::regex_match(pathname, m, std::regex(R"(^/api/members/([^/]+)$)")) &&
          method == "DELETE") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string memberId = urlDecode(m[1].str());
        auto target = g_store->memberById(memberId);
        if (!target || fieldStr(*target, "mess_id") != messId)
          return sendError(req, res, "Member not found in your mess", 404);
        if (fieldStr(*target, "role") == "admin")
          return sendError(req, res, "Cannot delete the mess admin.", 400);
        g_store->deleteMember(memberId);
        emitMessEvent(messId, "member-deleted");
        sendJson(req, res, {{"success", true}});
        return;
      }
    }

    // 9. Meals
    if (pathname == "/api/meals" && method == "GET") {
      json out = json::array();
      for (auto& meal : g_store->meals(messId, monthParam(req))) out.push_back(meal);
      sendJson(req, res, out);
      return;
    }
    if (pathname == "/api/meals/daily" && method == "POST") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      json raw = readJsonAny(req);
      std::vector<json> items;
      if (raw.is_array())
        for (auto& item : raw) items.push_back(item);
      else if (!raw.is_null())
        items.push_back(raw);
      std::vector<json> toSave;
      for (auto& item : items) {
        if (!item.is_object()) continue;
        std::string memberId = fieldStr(item, "member_id");
        std::string date = item.contains("date") && !item["date"].is_null()
                               ? utf8Slice(fieldStr(item, "date"), 10)
                               : currentDate();
        if (!isValidDate(date))
          return sendError(req, res, "Please provide a valid meal date (YYYY-MM-DD).", 400);
        double breakfast = fieldNum(item, "breakfast"), lunch = fieldNum(item, "lunch"),
               dinner = fieldNum(item, "dinner");
        if (memberId.empty()) continue;
        auto bad = [](double v) { return std::isnan(v) || v < 0 || v > 10; };
        if (bad(breakfast) || bad(lunch) || bad(dinner))
          return sendError(req, res, "Meal count must be between 0 and 10 per slot.", 400);
        auto member = g_store->memberById(memberId);
        if (!member || fieldStr(*member, "mess_id") != messId)
          return sendError(req, res, "Member does not belong to your mess.", 403);
        toSave.push_back({{"mess_id", messId},
                          {"member_id", memberId},
                          {"date", date},
                          {"breakfast", numJson(breakfast)},
                          {"lunch", numJson(lunch)},
                          {"dinner", numJson(dinner)}});
      }
      g_store->upsertMeals(toSave);
      emitMessEvent(messId, "meals-updated");
      sendJson(req, res, {{"success", true}, {"count", toSave.size()}});
      return;
    }

    // 10. Expenses
    if (pathname == "/api/expenses" && method == "GET") {
      json out = json::array();
      for (auto& e : g_store->expenses(messId, monthParam(req))) out.push_back(e);
      sendJson(req, res, out);
      return;
    }
    if ((pathname == "/api/expenses" || pathname == "/api/expenses/bulk") && method == "POST") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      json raw = readJsonAny(req);
      if (raw.is_null() || !raw.is_object() && !raw.is_array())
        return sendError(req, res, "Invalid JSON body", 400);
      bool isBulkEndpoint = pathname == "/api/expenses/bulk";
      std::optional<std::vector<json>> rawItems;
      if (raw.is_array()) {
        rawItems = std::vector<json>(raw.begin(), raw.end());
      } else if (raw.contains("items") && raw["items"].is_array()) {
        rawItems = std::vector<json>(raw["items"].begin(), raw["items"].end());
      } else if (!isBulkEndpoint) {
        rawItems = std::vector<json>{raw};
      }
      if (!rawItems || rawItems->empty())
        return sendError(req, res, "Please provide at least one expense to save.", 400);
      if (rawItems->size() > 100)
        return sendError(req, res, "You can add up to 100 expenses at once.", 400);
      bool isBatch = isBulkEndpoint || raw.is_array() ||
                     (raw.is_object() && raw.contains("items") && raw["items"].is_array());
      std::string nowIso = isoNow();
      std::vector<json> validated;
      for (size_t idx = 0; idx < rawItems->size(); ++idx) {
        const json& entry = (*rawItems)[idx];
        std::string rowPrefix = "Row #" + std::to_string(idx + 1) + ": ";
        if (!entry.is_object())
          return sendError(req, res,
                           "Expense row #" + std::to_string(idx + 1) + " is invalid.", 400);
        std::string type = entry.contains("type") && !entry["type"].is_null()
                               ? fieldStr(entry, "type")
                               : "meal";
        if (type != "meal" && type != "household")
          return sendError(req, res,
                           (isBatch ? rowPrefix : "") +
                               "Expense type must be either 'meal' or 'household'.",
                           400);
        double amount = fieldNum(entry, "amount");
        if (!std::isfinite(amount) || amount <= 0 || amount >= 10000000)
          return sendError(req, res,
                           (isBatch ? rowPrefix : "") +
                               "Amount must be greater than ৳0 and less than ৳10,000,000.",
                           400);
        std::string category = utf8Slice(trim(fieldStr(entry, "category")), 60);
        if (category.empty()) category = "Other";
        std::string description = utf8Slice(trim(fieldStr(entry, "description")), 300);
        std::string date = entry.contains("date") && !entry["date"].is_null()
                               ? utf8Slice(fieldStr(entry, "date"), 10)
                               : currentDate();
        if (!isValidDate(date))
          return sendError(req, res,
                           (isBatch ? rowPrefix : "") +
                               "Please provide a valid expense date (YYYY-MM-DD).",
                           400);
        std::string methodName = utf8Slice(
            trim(entry.contains("method") && !entry["method"].is_null()
                     ? fieldStr(entry, "method")
                     : "Cash"),
            40);
        if (methodName.empty()) methodName = "Cash";
        std::optional<std::string> memberId;
        if (entry.contains("member_id") && entry["member_id"].is_string() &&
            !trim(entry["member_id"].get<std::string>()).empty())
          memberId = trim(entry["member_id"].get<std::string>());
        if (memberId) {
          auto mem = g_store->memberById(*memberId);
          if (!mem || fieldStr(*mem, "mess_id") != messId)
            return sendError(req, res, "Member does not belong to your mess.", 403);
        }
        validated.push_back({{"id", generateUuid()},
                             {"mess_id", messId},
                             {"date", date},
                             {"type", type},
                             {"category", category},
                             {"description", description},
                             {"amount", numJson(amount)},
                             {"member_id", memberId ? json(*memberId) : json(nullptr)},
                             {"method", methodName},
                             {"created_at", nowIso}});
      }
      if (!isBatch && validated.size() == 1) {
        g_store->addExpenses(validated);
        emitMessEvent(messId, "expense-added");
        sendJson(req, res, {{"success", true}, {"id", fieldStr(validated[0], "id")}});
        return;
      }
      g_store->addExpenses(validated);
      emitMessEvent(messId, "expense-added");
      json ids = json::array(), items = json::array();
      for (auto& e : validated) {
        ids.push_back(fieldStr(e, "id"));
        items.push_back(e);
      }
      sendJson(req, res,
               {{"success", true}, {"count", validated.size()}, {"ids", ids}, {"items", items}});
      return;
    }
    {
      std::smatch m;
      bool isExpenseId =
          std::regex_match(pathname, m, std::regex(R"(^/api/expenses/([^/]+)$)"));
      if (isExpenseId && method == "PUT") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string expenseId = urlDecode(m[1].str());
        auto existing = g_store->expenseById(expenseId);
        if (!existing || fieldStr(*existing, "mess_id") != messId)
          return sendError(req, res, "Expense not found in your mess", 404);
        auto body = readJsonBody(req);
        if (!body) return sendError(req, res, "Invalid JSON body", 400);
        std::string type = body->contains("type") ? fieldStr(*body, "type")
                                                  : fieldStr(*existing, "type");
        if (type != "meal" && type != "household")
          return sendError(req, res, "Expense type must be either 'meal' or 'household'.", 400);
        double amount = body->contains("amount")
                            ? jsNumber((*body)["amount"])
                            : jsonNum(existing->value("amount", json(0)));
        if (!std::isfinite(amount) || amount <= 0 || amount >= 10000000)
          return sendError(req, res,
                           "Amount must be greater than ৳0 and less than ৳10,000,000.", 400);
        std::string nextDate = body->contains("date")
                                   ? utf8Slice(fieldStr(*body, "date"), 10)
                                   : fieldStr(*existing, "date");
        if (!isValidDate(nextDate))
          return sendError(req, res, "Please provide a valid expense date (YYYY-MM-DD).", 400);
        json updated = *existing;
        updated["date"] = nextDate;
        updated["type"] = type;
        if (body->contains("category"))
          updated["category"] = utf8Slice(trim(fieldStr(*body, "category")), 60);
        if (body->contains("description"))
          updated["description"] = utf8Slice(trim(fieldStr(*body, "description")), 300);
        updated["amount"] = numJson(amount);
        if (body->contains("method"))
          updated["method"] = utf8Slice(trim(fieldStr(*body, "method")), 40);
        if (body->contains("member_id")) {
          if ((*body)["member_id"].is_string() &&
              !trim((*body)["member_id"].get<std::string>()).empty())
            updated["member_id"] = trim((*body)["member_id"].get<std::string>());
          else
            updated["member_id"] = nullptr;
        }
        g_store->updateExpense(updated);
        emitMessEvent(messId, "expense-updated");
        sendJson(req, res, {{"success", true}, {"id", expenseId}});
        return;
      }
      if (isExpenseId && method == "DELETE") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string expenseId = urlDecode(m[1].str());
        auto existing = g_store->expenseById(expenseId);
        if (!existing || fieldStr(*existing, "mess_id") != messId)
          return sendError(req, res, "Expense not found in your mess", 404);
        g_store->deleteExpense(expenseId);
        emitMessEvent(messId, "expense-deleted");
        sendJson(req, res, {{"success", true}});
        return;
      }
    }

    // 11. Payments
    if (pathname == "/api/payments" && method == "GET") {
      json out = json::array();
      for (auto& p : g_store->payments(messId, monthParam(req))) out.push_back(p);
      sendJson(req, res, out);
      return;
    }
    if ((pathname == "/api/payments" || pathname == "/api/payments/bulk") && method == "POST") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      json rawBody = readJsonAny(req);
      if (rawBody.is_null()) return sendError(req, res, "Invalid JSON body", 400);
      bool isBatch = pathname == "/api/payments/bulk" || rawBody.is_array() ||
                     (rawBody.is_object() && rawBody.contains("items") &&
                      rawBody["items"].is_array());
      std::vector<json> rawItems;
      if (rawBody.is_array())
        rawItems.assign(rawBody.begin(), rawBody.end());
      else if (rawBody.is_object() && rawBody.contains("items") && rawBody["items"].is_array())
        rawItems.assign(rawBody["items"].begin(), rawBody["items"].end());
      else
        rawItems = {rawBody};
      if (rawItems.empty()) return sendError(req, res, "Please provide at least one payment.", 400);
      if (rawItems.size() > 100)
        return sendError(req, res, "You can add up to 100 payments at once.", 400);
      std::string nowIso = isoNow();
      std::vector<json> validated;
      std::map<std::string, bool> memberCache;
      for (size_t idx = 0; idx < rawItems.size(); ++idx) {
        const json& entry = rawItems[idx];
        std::string rowPrefix = "Row #" + std::to_string(idx + 1) + ": ";
        if (!entry.is_object())
          return sendError(req, res, rowPrefix + "Invalid payment payload.", 400);
        std::string memberId = trim(fieldStr(entry, "member_id"));
        double amount = fieldNum(entry, "amount");
        if (memberId.empty())
          return sendError(req, res, (isBatch ? rowPrefix : "") + "Member is required.", 400);
        if (!std::isfinite(amount) || amount <= 0 || amount >= 10000000)
          return sendError(req, res,
                           (isBatch ? rowPrefix : "") +
                               "Amount must be greater than ৳0 and less than ৳10,000,000.",
                           400);
        if (!memberCache.count(memberId)) {
          auto member = g_store->memberById(memberId);
          memberCache[memberId] = member && fieldStr(*member, "mess_id") == messId;
        }
        if (!memberCache[memberId])
          return sendError(req, res, "Member does not belong to your mess.", 403);
        std::string paymentDate = entry.contains("date") && !entry["date"].is_null()
                                      ? utf8Slice(fieldStr(entry, "date"), 10)
                                      : currentDate();
        if (!isValidDate(paymentDate))
          return sendError(req, res,
                           (isBatch ? rowPrefix : "") +
                               "Please provide a valid payment date (YYYY-MM-DD).",
                           400);
        std::string methodName = utf8Slice(
            trim(entry.contains("method") && !entry["method"].is_null()
                     ? fieldStr(entry, "method")
                     : "Cash"),
            40);
        if (methodName.empty()) methodName = "Cash";
        std::string kind = utf8Slice(
            trim(entry.contains("kind") && !entry["kind"].is_null() ? fieldStr(entry, "kind")
                                                                    : "Deposit"),
            30);
        if (kind.empty()) kind = "Deposit";
        validated.push_back(
            {{"id", generateUuid()},
             {"mess_id", messId},
             {"date", paymentDate},
             {"member_id", memberId},
             {"amount", numJson(amount)},
             {"method", methodName},
             {"kind", kind},
             {"reference", utf8Slice(trim(fieldStr(entry, "reference")), 100)},
             {"created_at", nowIso}});
      }
      if (!isBatch && validated.size() == 1) {
        g_store->addPayments(validated);
        emitMessEvent(messId, "payment-added");
        sendJson(req, res, {{"success", true}, {"id", fieldStr(validated[0], "id")}});
        return;
      }
      g_store->addPayments(validated);
      emitMessEvent(messId, "payment-added");
      json ids = json::array(), items = json::array();
      for (auto& p : validated) {
        ids.push_back(fieldStr(p, "id"));
        items.push_back(p);
      }
      sendJson(req, res,
               {{"success", true}, {"count", validated.size()}, {"ids", ids}, {"items", items}});
      return;
    }
    {
      std::smatch m;
      if (std::regex_match(pathname, m, std::regex(R"(^/api/payments/([^/]+)$)")) &&
          method == "DELETE") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string paymentId = urlDecode(m[1].str());
        auto existing = g_store->paymentById(paymentId);
        if (!existing || fieldStr(*existing, "mess_id") != messId)
          return sendError(req, res, "Payment not found in your mess", 404);
        g_store->deletePayment(paymentId);
        emitMessEvent(messId, "payment-deleted");
        sendJson(req, res, {{"success", true}});
        return;
      }
    }

    // 12. Accounting
    if (pathname == "/api/accounting/summary" && method == "GET") {
      sendJson(req, res, computeSummary(messId, monthParam(req)).summary);
      return;
    }
    if (pathname == "/api/accounting/ledger" && method == "GET") {
      json out = json::array();
      for (auto& row : buildLedger(computeSummary(messId, monthParam(req)))) out.push_back(row);
      sendJson(req, res, out);
      return;
    }
    {
      std::smatch m;
      if (std::regex_match(pathname, m,
                           std::regex(R"(^/api/accounting/statement/([^/]+)$)")) &&
          method == "GET") {
        std::string memberId = urlDecode(m[1].str());
        std::string month = monthParam(req);
        SummaryData data = computeSummary(messId, month);
        for (auto& row : buildLedger(data)) {
          if (fieldStr(row, "id") == memberId) {
            row["month"] = month;
            row["meal_rate"] = numJson(data.rate);
            sendJson(req, res, row);
            return;
          }
        }
        return sendError(req, res, "Member not found", 404);
      }
    }

    // 13. Notifications
    if (pathname == "/api/notifications" && method == "GET") {
      json out = json::array();
      for (auto& n : g_store->notifications(messId, claims->memberId, isAdmin)) out.push_back(n);
      sendJson(req, res, out);
      return;
    }
    if (pathname == "/api/notifications" && method == "POST") {
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      std::string title = utf8Slice(trim(fieldStr(*body, "title")), 120);
      std::string message = utf8Slice(trim(fieldStr(*body, "message")), 1000);
      if (title.empty() || message.empty())
        return sendError(req, res, "Title and message are required.", 400);
      std::string rawType = body->contains("type") && !(*body)["type"].is_null()
                                ? fieldStr(*body, "type")
                                : "notice";
      std::string type = (rawType == "notice" || rawType == "reminder" || rawType == "alert" ||
                          rawType == "info")
                             ? rawType
                             : "notice";
      std::optional<std::string> senderId = claims->memberId;
      std::optional<std::string> recipientId;
      if (body->contains("recipient_id") && (*body)["recipient_id"].is_string() &&
          !trim((*body)["recipient_id"].get<std::string>()).empty())
        recipientId = trim((*body)["recipient_id"].get<std::string>());
      if (!isAdmin) {
        if (!claims->memberId)
          return sendError(req, res, "Only verified mess members can send messages to the admin.",
                           403);
        auto caller = g_store->memberById(*claims->memberId);
        if (!caller || fieldStr(*caller, "mess_id") != messId ||
            fieldStr(*caller, "status") == "left" || fieldStr(*caller, "status") == "rejected")
          return sendError(req, res, "Only active mess members can send messages to the admin.",
                           403);
        senderId = fieldStr(*caller, "id");
        std::optional<std::string> adminMemberId;
        for (auto& member : g_store->members(messId))
          if (fieldStr(member, "role") == "admin") {
            adminMemberId = fieldStr(member, "id");
            break;
          }
        if (!adminMemberId) return sendError(req, res, "Mess admin not found.", 404);
        if (recipientId && *recipientId != *adminMemberId)
          return sendError(req, res, "Members can only send messages to the mess admin.", 403);
        recipientId = adminMemberId;
      }
      std::string id = generateUuid();
      g_store->addNotification(
          {{"id", id},
           {"mess_id", messId},
           {"sender_id", senderId ? json(*senderId) : json(nullptr)},
           {"recipient_id", recipientId ? json(*recipientId) : json(nullptr)},
           {"title", title},
           {"message", message},
           {"type", type},
           {"created_at", isoNow()}});
      emitMessEvent(messId, "notification-added");
      sendJson(req, res, {{"success", true}, {"id", id}});
      return;
    }
    {
      std::smatch m;
      if (std::regex_match(pathname, m, std::regex(R"(^/api/notifications/([^/]+)$)")) &&
          method == "DELETE") {
        if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
        std::string notifId = urlDecode(m[1].str());
        auto existing = g_store->notificationById(notifId);
        if (!existing || fieldStr(*existing, "mess_id") != messId)
          return sendError(req, res, "Notification not found in your mess", 404);
        g_store->deleteNotification(notifId);
        emitMessEvent(messId, "notification-deleted");
        sendJson(req, res, {{"success", true}});
        return;
      }
    }

    // 14. Settings
    if (pathname == "/api/settings" && method == "PUT") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      auto body = readJsonBody(req);
      if (!body) return sendError(req, res, "Invalid JSON body", 400);
      json updated = mess;
      if (body->contains("name")) {
        std::string v = utf8Slice(trim(fieldStr(*body, "name")), 80);
        updated["name"] = v.empty() ? fieldStr(mess, "name") : v;
      }
      if (body->contains("address"))
        updated["address"] = utf8Slice(trim(fieldStr(*body, "address")), 200);
      if (body->contains("manager")) {
        std::string v = utf8Slice(trim(fieldStr(*body, "manager")), 80);
        updated["manager"] = v.empty() ? fieldStr(mess, "manager") : v;
      }
      if (body->contains("start_day")) {
        double v = jsNumber((*body)["start_day"]);
        double fallback = jsonNum(mess.value("start_day", json(1)));
        if (std::isnan(v) || v == 0) v = fallback;
        updated["start_day"] = static_cast<int>(std::min(28.0, std::max(1.0, v)));
      }
      if (body->contains("currency")) {
        std::string v = utf8Slice(trim(fieldStr(*body, "currency")), 20);
        updated["currency"] = v.empty() ? fieldStr(mess, "currency") : v;
      }
      if (body->contains("show_invite_to_members")) {
        const json& v = (*body)["show_invite_to_members"];
        updated["show_invite_to_members"] =
            v.is_boolean() ? v.get<bool>()
                           : !(v.is_null() || (v.is_number() && v.get<double>() == 0) ||
                               (v.is_string() && v.get<std::string>().empty()));
      }
      auto categories = [&](const char* key) {
        if (body->contains(key) && (*body)[key].is_array()) {
          json out = json::array();
          for (auto& el : (*body)[key]) {
            std::string s = trim(jsString(el));
            if (!s.empty()) out.push_back(s);
          }
          updated[key] = out;
        }
      };
      categories("meal_categories");
      categories("household_categories");
      g_store->updateMess(updated);
      emitMessEvent(messId, "settings-updated");
      sendJson(req, res, {{"success", true}});
      return;
    }
    if (pathname == "/api/settings/regenerate-code" && method == "POST") {
      if (!isAdmin) return sendError(req, res, "Forbidden: Admin privileges required", 403);
      std::string newCode = freshInviteCode();
      g_store->regenerateInviteCode(messId, newCode);
      emitMessEvent(messId, "invite-code-regenerated");
      sendJson(req, res, {{"success", true}, {"code", newCode}});
      return;
    }
    if (pathname == "/api/settings/invite-code" && method == "GET") {
      if (!isAdmin && !mess.value("show_invite_to_members", true))
        return sendError(req, res, "Invitation code is hidden by admin.", 403);
      sendJson(req, res,
               {{"code", fieldStr(mess, "invite_code")},
                {"show_invite_to_members", mess.value("show_invite_to_members", true)}});
      return;
    }

    return sendError(req, res, "Route not found: " + method + " " + pathname, 404);
  } catch (const std::exception& err) {
    std::cerr << "[API Error] " << err.what() << "\n";
    sendError(req, res, err.what(), 500);
  }
}

int main() {
  std::string databaseUrl = envOr("DATABASE_URL");
  if (databaseUrl.empty()) databaseUrl = envOr("POSTGRES_URL");
  std::unique_ptr<Store> store;
  if (!trim(databaseUrl).empty()) {
#ifdef MESS_WITH_POSTGRES
    try {
      store = std::make_unique<PgStore>(trim(databaseUrl));
      std::cout << "Storage: PostgreSQL\n";
    } catch (const std::exception& err) {
      // Match db.ts: fall back to the standalone store if Postgres is
      // unreachable. Never log the connection string.
      std::cerr << "[DB] PostgreSQL unreachable — falling back to standalone store: "
                << err.what() << "\n";
    }
#else
    std::cerr << "[DB] DATABASE_URL is set but this binary was built without libpq; "
                 "falling back to standalone store. Rebuild with libpq-dev installed.\n";
#endif
  }
  if (!store) {
    std::string dataPath = envOr("DATA_PATH");
    if (dataPath.empty()) dataPath = ".data/mess_store_api.json";
    store = std::make_unique<JsonStore>(dataPath);
    std::cout << "Storage: JSON file\n";
  }
  g_store = store.get();

  int port = 8080;
  try {
    port = std::stoi(envOr("PORT", "8080"));
  } catch (...) {
  }
  httplib::Server svr;
  svr.set_payload_max_length(1024 * 1024);  // 1 MiB JSON body limit
  auto handler = [](const httplib::Request& req, httplib::Response& res) {
    handleApi(req, res);
  };
  svr.Get(R"(/api/.*)", handler);  // cpp-httplib routes HEAD to Get handlers
  svr.Post(R"(/api/.*)", handler);
  svr.Put(R"(/api/.*)", handler);
  svr.Delete(R"(/api/.*)", handler);
  svr.Patch(R"(/api/.*)", handler);
  svr.Options(R"(/api/.*)", handler);
  svr.set_error_handler([](const httplib::Request& req, httplib::Response& res) {
    if (res.body.empty())
      sendError(req, res, "Route not found: " + req.method + " " + req.path, res.status);
  });
  std::cout << "Shared Table Ledger API (C++) listening on 0.0.0.0:" << port << "\n";
  if (!svr.listen("0.0.0.0", port)) {
    std::cerr << "Failed to bind 0.0.0.0:" << port << "\n";
    return 1;
  }
  return 0;
}
