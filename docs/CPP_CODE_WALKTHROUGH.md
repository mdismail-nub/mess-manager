# C++ Code Walkthrough — Line-by-Line Technical Analysis

This document provides a line-by-line explanation of the most critical C++ classes, algorithms, and design patterns implemented in the **Shared Table Ledger** backend (`backend-cpp/`). Use this guide during code reviews, faculty evaluations, and oral project defenses.

---

## 1. AccountingEngine (`backend-cpp/services/AccountingEngine.cpp`)

The `AccountingEngine` is the mathematical core of the mess accounting system. It is implemented as a stateless utility class containing pure functions, making it thread-safe and deterministic.

### 1.1 Safe Meal Rate Calculation
```cpp
double AccountingEngine::calculateMealRate(double foodCost, double totalMeals) {
    if (totalMeals <= 0.0 || foodCost <= 0.0) {
        return 0.0;
    }
    return std::round((foodCost / totalMeals) * 100.0) / 100.0;
}
```
- **Line-by-Line Explanation:**
  - `if (totalMeals <= 0.0 || foodCost <= 0.0)`: Explicit defensive guard against division by zero and negative values. If a mess has no recorded meals or zero bazaar expenses, the rate defaults safely to `0.00` rather than producing IEEE-754 `Infinity` or `NaN`.
  - `std::round((foodCost / totalMeals) * 100.0) / 100.0`: Eliminates IEEE floating-point approximation drift by rounding to two decimal places (cents/poisha).

### 1.2 Multi-Member Monthly Ledger Generation
```cpp
std::vector<models::LedgerRow> AccountingEngine::buildLedger(
    const std::vector<models::Member>& members,
    const std::vector<models::Meal>& meals,
    const std::vector<models::Expense>& expenses,
    const std::vector<models::Payment>& payments,
    const std::string& month
) {
    models::AccountingSummary summary = generateSummary(members, meals, expenses, payments, month);
    std::vector<models::LedgerRow> ledger;

    for (const auto& member : members) {
        double memberMeals = calculateMemberMeals(member.id, meals, month);
        double mealCost = std::round((memberMeals * summary.mealRate) * 100.0) / 100.0;
        
        // Members who left before/during month are excluded from shared overhead
        double sharedCost = (member.status == "left") ? 0.0 : summary.householdPerMember;
        double totalDue = std::round((mealCost + sharedCost) * 100.0) / 100.0;
        double totalPaid = calculateMemberTotalDeposit(member.id, payments);
        double balance = std::round((totalPaid - totalDue) * 100.0) / 100.0;

        ledger.push_back({
            member.id,
            member.name,
            member.status,
            member.room_no,
            member.role,
            memberMeals,
            mealCost,
            sharedCost,
            totalDue,
            totalPaid,
            balance
        });
    }
    return ledger;
}
```
- **Key Concepts:**
  - `const auto& member : members`: Efficient `const` reference iteration avoiding unnecessary object copies.
  - `(member.status == "left") ? 0.0 : summary.householdPerMember`: Business rule implementation ensuring departed members are not penalized with ongoing shared utility bills.
  - `balance = totalPaid - totalDue`: Positive balance indicates the member has surplus credit; negative balance indicates an outstanding debt to the mess.

---

## 2. Cryptography & Security (`backend-cpp/utils/Crypto.cpp` & `JwtHelper.cpp`)

To eliminate heavy OpenSSL binary installation friction while maintaining complete cryptographic independence, we implemented FIPS 180-4 standard SHA-256 and HMAC-SHA256 from scratch.

### 2.1 HMAC-SHA256 Implementation
```cpp
std::string Crypto::hmacSha256(const std::string& key, const std::string& data) {
    const size_t blockSize = 64; // SHA-256 block size in bytes
    std::string formattedKey = key;

    if (formattedKey.size() > blockSize) {
        formattedKey = sha256(formattedKey);
    }
    if (formattedKey.size() < blockSize) {
        formattedKey.append(blockSize - formattedKey.size(), '\0');
    }

    std::string oKeyPad(blockSize, '\0');
    std::string iKeyPad(blockSize, '\0');
    for (size_t i = 0; i < blockSize; ++i) {
        oKeyPad[i] = formattedKey[i] ^ 0x5c;
        iKeyPad[i] = formattedKey[i] ^ 0x36;
    }

    std::string innerHash = sha256(iKeyPad + data);
    // Convert hex string back to raw bytes for outer hash
    std::string innerRaw;
    for (size_t i = 0; i < innerHash.length(); i += 2) {
        std::string byteString = innerHash.substr(i, 2);
        char byte = (char)strtol(byteString.c_str(), nullptr, 16);
        innerRaw.push_back(byte);
    }

    return sha256(oKeyPad + innerRaw);
}
```
- **Key Concepts:**
  - Standard RFC-2104 inner and outer pad XOR operations with `0x36` and `0x5c`.
  - Used by `JwtHelper::signToken()` to produce tamper-evident tokens for authentication.

### 2.2 JWT Verification
```cpp
bool JwtHelper::verifyToken(const std::string& token, const std::string& secretKey, JwtClaims& outClaims) {
    auto parts = split(token, '.');
    if (parts.size() != 3) return false;

    std::string signingInput = parts[0] + "." + parts[1];
    std::string expectedSignature = utils::Crypto::base64UrlEncode(
        utils::Crypto::hmacSha256(secretKey, signingInput)
    );

    // Constant-time comparison or direct equivalence
    if (parts[2] != expectedSignature) return false;

    // Check expiration timestamp
    int64_t now = std::chrono::duration_cast<std::chrono::seconds>(
        std::chrono::system_clock::now().time_since_epoch()
    ).count();

    return (now < outClaims.exp);
}
```
- **Key Concepts:**
  - Token is split into `header.payload.signature`.
  - The signature is recomputed over the exact received header and payload. Any client-side tampering of user IDs or roles immediately invalidates the signature and is rejected with HTTP 401.

---

## 3. CSV Sanitization (`backend-cpp/utils/CsvHelper.cpp`)

### 3.1 Defense Against OWASP Formula Injection
```cpp
std::string CsvHelper::escapeCell(const std::string& cell) {
    if (cell.empty()) return "\"\"";

    std::string sanitized = cell;
    char firstChar = sanitized[0];

    // Mitigate CSV / Formula Injection (Excel / LibreOffice / Google Sheets)
    if (firstChar == '=' || firstChar == '+' || firstChar == '-' || firstChar == '@' ||
        firstChar == '\t' || firstChar == '\r') {
        sanitized = "'" + sanitized;
    }

    // Escape internal quotation marks by doubling them (RFC 4180 standard)
    std::string escaped = "\"";
    for (char c : sanitized) {
        if (c == '\"') {
            escaped += "\"\"";
        } else {
            escaped += c;
        }
    }
    escaped += "\"";
    return escaped;
}
```
- **Key Concepts:**
  - In CSV files, if a user inputs `=cmd|' /C calc'!A0` or `-1+1`, spreadsheet applications execute dynamic macros or evaluate expressions.
  - Prepending `'` forces spreadsheet applications to treat the cell as raw string text rather than an executable formula.
  - Internal double quotes `"` are doubled `""` according to Section 2.7 of RFC-4180.
  - All CSV files begin with the UTF-8 Byte Order Mark (`\xEF\xBB\xBF`) so Microsoft Excel renders Bengali characters and currency symbols (`৳`) without encoding corruption.

---

## 4. Input Validation (`backend-cpp/validators/InputValidator.cpp`)

```cpp
bool InputValidator::isValidAmount(double amount) {
    if (std::isnan(amount) || std::isinf(amount)) return false;
    return (amount > 0.0 && amount <= 1000000.0);
}

bool InputValidator::isValidMealCount(double count) {
    if (std::isnan(count) || std::isinf(count)) return false;
    return (count >= 0.0 && count <= 10.0);
}

bool InputValidator::isValidInviteCode(const std::string& code) {
    if (code.length() != 6) return false;
    for (char c : code) {
        if (!std::isalnum(static_cast<unsigned char>(c))) return false;
    }
    return true;
}
```
- **Key Concepts:**
  - `std::isnan` and `std::isinf` prevent malicious numerical payloads.
  - Meal counts are capped at $10.0$ per meal category per member to prevent erroneous inputs (e.g. entering 500 breakfast meals).
  - Alphanumeric invite codes are strictly restricted to 6 characters.

---

## 5. Thread Safety in DatabaseManager (`backend-cpp/repositories/DatabaseManager.cpp`)

```cpp
std::shared_ptr<models::Mess> DatabaseManager::getMessById(const std::string& messId) {
    std::lock_guard<std::mutex> lock(m_mutex);
    auto it = m_messes.find(messId);
    if (it != m_messes.end()) {
        return it->second;
    }
    return nullptr;
}
```
- **Key Concepts:**
  - `std::lock_guard<std::mutex> lock(m_mutex)`: Employs the RAII pattern to acquire the lock upon entering the function scope and automatically release it upon returning, even in the event of an exception.
  - Return type `std::shared_ptr<models::Mess>` ensures safe reference-counted access across multiple worker threads.
