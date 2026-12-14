#!/usr/bin/env bash
# Package Syaqil Laundry (Laravel 10 + React SPA) for InfinityFree shared hosting.
# Produces:
#   dist-infinityfree/htdocs/                              (upload via FileZilla FTP)
#   dist-infinityfree/syaqil_laundry_infinityfree.sql      (import via phpMyAdmin)
#   dist-infinityfree/syaqil-laundry-infinityfree-htdocs.zip (local archive)

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT_DIR="$ROOT_DIR/dist-infinityfree"
STAGE_DIR="$OUT_DIR/htdocs"
SQL_FILE="$OUT_DIR/syaqil_laundry_infinityfree.sql"
ZIP_FILE="$OUT_DIR/syaqil-laundry-infinityfree-htdocs.zip"

cd "$ROOT_DIR"

echo "==> Building fresh Vite frontend..."
npm run build >/dev/null

echo "==> Preparing staging directory: $STAGE_DIR"
rm -rf "$OUT_DIR"
mkdir -p "$STAGE_DIR/public/assets" \
  "$STAGE_DIR/bootstrap/cache" \
  "$STAGE_DIR/storage/app/public" \
  "$STAGE_DIR/storage/framework/cache/data" \
  "$STAGE_DIR/storage/framework/sessions" \
  "$STAGE_DIR/storage/framework/views" \
  "$STAGE_DIR/storage/logs"

# Keep empty runtime directories intact when web extractors (e.g. MonstaFTP) skip empty folders.
touch \
  "$STAGE_DIR/storage/app/public/.gitkeep" \
  "$STAGE_DIR/storage/framework/cache/data/.gitkeep" \
  "$STAGE_DIR/storage/framework/sessions/.gitkeep" \
  "$STAGE_DIR/storage/framework/views/.gitkeep" \
  "$STAGE_DIR/storage/logs/.gitkeep"

echo "==> Copying Laravel backend..."
cp -a app config database resources routes artisan composer.json composer.lock "$STAGE_DIR/"
cp -a bootstrap/app.php "$STAGE_DIR/bootstrap/"
cp -a public/index.php public/index.html public/connection.css public/favicon.ico public/robots.txt "$STAGE_DIR/public/"

# Keep only active Vite output (from public/index.html + chunk/font references) and referenced PNGs.
echo "==> Selecting active frontend assets..."
php -r '
$root = $argv[1];
$stageAssets = $argv[2];
$srcAssets = $root . "/public/assets";
$needed = [];

$addMatches = function (string $text) use (&$needed) {
    if (preg_match_all("/\/assets\/([A-Za-z0-9._-]+)/", $text, $m)) {
        foreach ($m[1] as $f) {
            $needed[$f] = true;
        }
    }
    // Dynamic ES chunk imports inside built Vite JS (e.g. "./jspdf.es.min-xxxx.js")
    if (preg_match_all("/\"\.\/([A-Za-z0-9._-]+\.(?:js|css|woff2?|png|svg))\"/", $text, $m)) {
        foreach ($m[1] as $f) {
            $needed[$f] = true;
        }
    }
    // Relative url(...) inside built CSS (e.g. url(./inter-...woff2))
    if (preg_match_all("/url\((?:[\"'\'']?)(?:\.\/)?([A-Za-z0-9._-]+\.(?:woff2?|png|svg|jpg|jpeg|webp))(?:[\"'\'']?)\)/", $text, $m)) {
        foreach ($m[1] as $f) {
            $needed[$f] = true;
        }
    }
};

$queue = [];
$seen = [];
$scanSeeds = [
    $root . "/public/index.html",
    $root . "/public/connection.css",
    $root . "/resources/views/public_receipt.blade.php",
];
foreach ($scanSeeds as $seed) {
    if (is_file($seed)) {
        $addMatches(file_get_contents($seed));
    }
}
foreach (glob($root . "/src/{,*/}*", GLOB_BRACE) as $srcFile) {
    if (is_file($srcFile)) {
        $addMatches(file_get_contents($srcFile));
    }
}
// Include dynamically-templated Owner banner sprites from src/owner/OwnerComponents.jsx
foreach (["dashboard", "employees", "services", "customers", "receipts"] as $ownerSprite) {
    $needed["owner-" . $ownerSprite . "-reference.png"] = true;
}

$queue = array_keys($needed);
while ($file = array_shift($queue)) {
    if (isset($seen[$file])) continue;
    $seen[$file] = true;
    $full = $srcAssets . "/" . $file;
    if (!is_file($full)) continue;
    copy($full, $stageAssets . "/" . $file);
    if (preg_match("/\.(js|css)$/", $file)) {
        $before = count($needed);
        $addMatches(file_get_contents($full));
        if (count($needed) > $before) {
            foreach (array_keys($needed) as $f) {
                if (!isset($seen[$f])) $queue[] = $f;
            }
        }
    }
}
echo "    Copied " . count($seen) . " active asset files.\n";
' "$ROOT_DIR" "$STAGE_DIR/public/assets"

# Guard against stray leading whitespace before <?php (prevents headers-already-sent on production).
php -r '
$stage = $argv[1];
$it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($stage));
$fixed = 0;
foreach ($it as $file) {
    if (!$file->isFile() || $file->getExtension() !== "php") continue;
    $path = $file->getPathname();
    if (str_contains($path, "/resources/views/")) continue;
    $content = file_get_contents($path);
    if (preg_match("/^\s+<\?php/", $content)) {
        file_put_contents($path, ltrim($content));
        fwrite(STDERR, "    WARNING: trimmed leading whitespace before <?php in staged " . substr($path, strlen($stage) + 1) . "\n");
        $fixed++;
    }
}
' "$STAGE_DIR"

echo "==> Writing InfinityFree-safe .htaccess files..."
cat > "$STAGE_DIR/.htaccess" <<'EOF'
<IfModule mod_rewrite.c>
    RewriteEngine On

    # Block hidden files & folders (.env, .git, etc.) except .well-known for Free SSL verification
    RewriteCond %{REQUEST_URI} !^/\.well-known(/|$)
    RewriteRule "(^|/)\." - [F,L]

    # Block direct web access to Laravel internals
    RewriteRule ^(app|bootstrap|config|database|resources|routes|storage|vendor)(/|$) - [F,L]
    RewriteRule ^(artisan|composer\.(json|lock)|package(-lock)?\.json|phpunit\.xml|vite\.config\.js|README\.md|AGENTS\.md|SECURITY\.md)$ - [F,L]

    # Route root "/" directly to public/index.php (prevents directory-index 403 on shared hosts)
    RewriteRule ^$ public/index.php [L]

    # Route all remaining requests into public/ (except .well-known)
    RewriteCond %{REQUEST_URI} !^/\.well-known(/|$)
    RewriteCond %{REQUEST_URI} !^/public/
    RewriteRule ^(.*)$ public/$1 [L]
</IfModule>
EOF

# Omit Options directives in public/.htaccess because InfinityFree Apache returns 500 on Options overrides.
cat > "$STAGE_DIR/public/.htaccess" <<'EOF'
<IfModule mod_rewrite.c>
    RewriteEngine On

    # Handle Authorization Header
    RewriteCond %{HTTP:Authorization} .
    RewriteRule .* - [E=HTTP_AUTHORIZATION:%{HTTP:Authorization}]

    # Redirect Trailing Slashes If Not A Folder...
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteCond %{REQUEST_URI} (.+)/$
    RewriteRule ^ %1 [L,R=301]

    # Send Requests To Front Controller...
    RewriteCond %{REQUEST_FILENAME} !-d
    RewriteCond %{REQUEST_FILENAME} !-f
    RewriteRule ^ index.php [L]
</IfModule>
EOF

echo "==> Installing production PHP dependencies (--no-dev --optimize-autoloader)..."
APP_KEY="base64:$(php -r 'echo base64_encode(random_bytes(32));')"
cat > "$STAGE_DIR/.env" <<EOF
APP_NAME="Syaqil Laundry"
APP_ENV=production
APP_KEY=${APP_KEY}
APP_DEBUG=false
APP_URL=https://GANTI-DOMAIN-KAMU.infinityfreeapp.com

LOG_CHANNEL=stack
LOG_LEVEL=error

DB_CONNECTION=mysql
DB_HOST=sqlXXX.infinityfree.com
DB_PORT=3306
DB_DATABASE=if0_XXXXXXXX_syaqil
DB_USERNAME=if0_XXXXXXXX
DB_PASSWORD=GANTI_PASSWORD_MYSQL_KAMU

SESSION_DRIVER=file
SESSION_LIFETIME=120
SESSION_SECURE_COOKIE=false
CACHE_DRIVER=file
QUEUE_CONNECTION=sync

PUBLIC_RECEIPT_BASE_URL=https://GANTI-DOMAIN-KAMU.infinityfreeapp.com
CORS_ALLOWED_ORIGINS=https://GANTI-DOMAIN-KAMU.infinityfreeapp.com
SANCTUM_STATEFUL_DOMAINS=GANTI-DOMAIN-KAMU.infinityfreeapp.com
EOF

(
  cd "$STAGE_DIR"
  COMPOSER_EXTRA=()
  if ! php -m | grep -qi '^iconv$'; then
    COMPOSER_EXTRA+=(--ignore-platform-req=ext-iconv)
  fi
  composer install --no-dev --prefer-dist --no-interaction --optimize-autoloader "${COMPOSER_EXTRA[@]}"
)

echo "==> Generating InfinityFree MyISAM SQL dump: $SQL_FILE"
php -- "$SQL_FILE" <<'PHP'
<?php
$ownerHash = password_hash("OwnerSyaqil!2026", PASSWORD_BCRYPT, ["cost" => 12]);
$kasirHash = password_hash("KasirSyaqil!2026", PASSWORD_BCRYPT, ["cost" => 12]);
$now = gmdate("Y-m-d H:i:s", time() + 7 * 3600);

$migrations = [
    "2019_08_19_000000_create_failed_jobs_table",
    "2019_12_14_000001_create_personal_access_tokens_table",
    "2024_01_01_000001_create_syaqil_core_schema",
    "2024_01_01_000002_create_owner_and_management_tables",
    "2026_10_13_000001_add_perfume_and_public_token_to_orders_table",
    "2026_10_13_000002_add_payment_status_to_orders_table",
    "2026_10_25_000001_cleanup_unused_columns",
    "2026_11_15_000001_complete_owner_features",
    "2026_11_30_000001_expand_business_settings_value_column",
    "2026_12_01_000001_support_cancelled_order_status",
    "2026_12_04_000001_create_sessions_and_cache_tables",
];

$migValues = [];
foreach ($migrations as $m) {
    $migValues[] = "(" . var_export($m, true) . ", 1)";
}
$migSql = implode(",\n  ", $migValues);

$sql = <<<SQL
-- Syaqil Laundry (LaundryFlow) — InfinityFree MySQL Import File
-- Compatible with InfinityFree MyISAM (no InnoDB/FK, indexed VARCHAR <= 191 for utf8mb4 1000-byte key limit).
-- Import directly into your selected if0_XXXXXXXX_* database in InfinityFree phpMyAdmin.

SET NAMES utf8mb4;
SET SQL_MODE = 'NO_AUTO_VALUE_ON_ZERO';
SET time_zone = '+07:00';

CREATE TABLE IF NOT EXISTS `migrations` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `migration` VARCHAR(191) NOT NULL,
  `batch` INT NOT NULL,
  PRIMARY KEY (`id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `failed_jobs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `uuid` VARCHAR(191) NOT NULL,
  `connection` TEXT NOT NULL,
  `queue` TEXT NOT NULL,
  `payload` LONGTEXT NOT NULL,
  `exception` LONGTEXT NOT NULL,
  `failed_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `failed_jobs_uuid_unique` (`uuid`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `personal_access_tokens` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `tokenable_type` VARCHAR(191) NOT NULL,
  `tokenable_id` BIGINT UNSIGNED NOT NULL,
  `name` VARCHAR(191) NOT NULL,
  `token` VARCHAR(64) NOT NULL,
  `abilities` TEXT NULL,
  `last_used_at` TIMESTAMP NULL DEFAULT NULL,
  `expires_at` TIMESTAMP NULL DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `personal_access_tokens_token_unique` (`token`),
  KEY `personal_access_tokens_tokenable_type_tokenable_id_index` (`tokenable_type`, `tokenable_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `users` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `username` VARCHAR(60) NOT NULL,
  `password_hash` VARCHAR(255) NOT NULL,
  `role` ENUM('cashier','owner') NOT NULL DEFAULT 'cashier',
  `phone` VARCHAR(20) NULL DEFAULT NULL,
  `shift` VARCHAR(30) NULL DEFAULT 'Pagi',
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `last_login_at` DATETIME NULL DEFAULT NULL,
  `remember_token` VARCHAR(100) NULL DEFAULT NULL,
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `users_username_unique` (`username`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `customers` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(100) NOT NULL,
  `phone` VARCHAR(20) NOT NULL,
  `email` VARCHAR(160) NULL DEFAULT NULL,
  `notes` VARCHAR(1000) NOT NULL DEFAULT '',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `customers_phone_unique` (`phone`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `services` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `name` VARCHAR(80) NOT NULL,
  `kind` VARCHAR(40) NOT NULL DEFAULT 'Pakaian',
  `price` INT UNSIGNED NOT NULL,
  `unit` VARCHAR(16) NOT NULL,
  `duration_hours` INT UNSIGNED NULL DEFAULT NULL,
  `active` TINYINT(1) NOT NULL DEFAULT 1,
  `description` VARCHAR(255) NULL DEFAULT NULL,
  `tone` VARCHAR(20) NULL DEFAULT 'blue',
  `symbol` VARCHAR(30) NULL DEFAULT 'shirt',
  PRIMARY KEY (`id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `orders` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `number` VARCHAR(40) NULL DEFAULT NULL,
  `request_key` VARCHAR(80) NOT NULL,
  `request_hash` CHAR(64) NULL DEFAULT NULL,
  `customer_id` BIGINT UNSIGNED NOT NULL,
  `cashier_id` BIGINT UNSIGNED NOT NULL,
  `customer_name` VARCHAR(100) NOT NULL,
  `customer_phone` VARCHAR(20) NOT NULL,
  `subtotal` INT UNSIGNED NOT NULL,
  `total` INT UNSIGNED NOT NULL,
  `method` VARCHAR(20) NOT NULL DEFAULT 'cash',
  `paid` INT UNSIGNED NOT NULL,
  `change_amount` INT UNSIGNED NOT NULL,
  `payment_status` VARCHAR(20) NOT NULL DEFAULT 'paid',
  `status` ENUM('Diterima','Diproses','Selesai','Diambil','Dibatalkan') NOT NULL DEFAULT 'Diterima',
  `notes` VARCHAR(1000) NOT NULL DEFAULT '',
  `public_token` VARCHAR(64) NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `due_at` DATETIME NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `orders_number_unique` (`number`),
  UNIQUE KEY `orders_request_key_unique` (`request_key`),
  UNIQUE KEY `orders_public_token_unique` (`public_token`),
  KEY `orders_status_created_at_index` (`status`, `created_at`),
  KEY `orders_customer_id_index` (`customer_id`),
  KEY `orders_cashier_id_index` (`cashier_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_items` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `service_id` BIGINT UNSIGNED NOT NULL,
  `service_name` VARCHAR(80) NOT NULL,
  `unit` VARCHAR(16) NOT NULL,
  `price` INT UNSIGNED NOT NULL,
  `quantity` DECIMAL(6,2) NOT NULL,
  `category` VARCHAR(40) NOT NULL,
  `subtotal` INT UNSIGNED NOT NULL,
  PRIMARY KEY (`id`),
  KEY `order_items_order_id_index` (`order_id`),
  KEY `order_items_service_id_index` (`service_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `status_history` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `status` VARCHAR(20) NOT NULL,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `status_history_order_id_index` (`order_id`),
  KEY `status_history_user_id_index` (`user_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `notifications` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `status` VARCHAR(24) NOT NULL,
  `message` VARCHAR(300) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `notifications_order_id_index` (`order_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `login_attempts` (
  `ip_hash` CHAR(64) NOT NULL,
  `attempts` INT NOT NULL DEFAULT 0,
  `last_attempt` DATETIME NOT NULL,
  PRIMARY KEY (`ip_hash`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `expenses` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `date` DATE NOT NULL,
  `category` VARCHAR(50) NOT NULL,
  `description` VARCHAR(255) NOT NULL,
  `amount` INT UNSIGNED NOT NULL,
  `actor` VARCHAR(100) NOT NULL,
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `expenses_date_category_index` (`date`, `category`),
  KEY `expenses_user_id_index` (`user_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `price_histories` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `service_id` BIGINT UNSIGNED NOT NULL,
  `service_name` VARCHAR(80) NOT NULL,
  `date` DATE NOT NULL,
  `old_price` INT UNSIGNED NOT NULL,
  `new_price` INT UNSIGNED NOT NULL,
  `actor` VARCHAR(100) NOT NULL,
  `reason` VARCHAR(255) NOT NULL DEFAULT '',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `price_histories_service_id_index` (`service_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `order_corrections` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NOT NULL,
  `user_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `type` VARCHAR(50) NOT NULL,
  `reason` VARCHAR(255) NOT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'Selesai',
  `decision_note` TEXT NULL,
  `decided_at` TIMESTAMP NULL DEFAULT NULL,
  `old_values` LONGTEXT NULL,
  `new_values` LONGTEXT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `order_corrections_order_id_index` (`order_id`),
  KEY `order_corrections_user_id_index` (`user_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `account_activities` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `order_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `name` VARCHAR(100) NOT NULL,
  `type` VARCHAR(50) NOT NULL,
  `detail` VARCHAR(255) NOT NULL,
  `ip_address` VARCHAR(45) NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `account_activities_user_id_index` (`user_id`),
  KEY `account_activities_order_id_index` (`order_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `business_settings` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `key` VARCHAR(80) NOT NULL,
  `value` LONGTEXT NULL,
  `group` VARCHAR(40) NOT NULL DEFAULT 'general',
  `created_at` TIMESTAMP NULL DEFAULT NULL,
  `updated_at` TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `business_settings_key_unique` (`key`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `whatsapp_logs` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `order_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `phone` VARCHAR(25) NOT NULL,
  `type` VARCHAR(40) NOT NULL,
  `payload` TEXT NULL,
  `status` VARCHAR(30) NOT NULL DEFAULT 'pending',
  `error_message` TEXT NULL,
  `sent_at` DATETIME NULL DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `whatsapp_logs_status_created_at_index` (`status`, `created_at`),
  KEY `whatsapp_logs_order_id_index` (`order_id`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `sessions` (
  `id` VARCHAR(191) NOT NULL,
  `user_id` BIGINT UNSIGNED NULL DEFAULT NULL,
  `ip_address` VARCHAR(45) NULL DEFAULT NULL,
  `user_agent` TEXT NULL,
  `payload` LONGTEXT NOT NULL,
  `last_activity` INT NOT NULL,
  PRIMARY KEY (`id`),
  KEY `sessions_user_id_index` (`user_id`),
  KEY `sessions_last_activity_index` (`last_activity`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cache` (
  `key` VARCHAR(191) NOT NULL,
  `value` MEDIUMTEXT NOT NULL,
  `expiration` INT NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS `cache_locks` (
  `key` VARCHAR(191) NOT NULL,
  `owner` VARCHAR(191) NOT NULL,
  `expiration` INT NOT NULL,
  PRIMARY KEY (`key`)
) ENGINE=MyISAM DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Seed migration history
INSERT INTO `migrations` (`migration`, `batch`) VALUES
  {$migSql};

-- Seed default accounts (CHANGE PASSWORDS AFTER FIRST LOGIN)
INSERT IGNORE INTO `users` (`name`, `username`, `password_hash`, `role`, `phone`, `shift`, `active`, `created_at`, `updated_at`) VALUES
  ('Desi Gusrianita', 'owner', '{$ownerHash}', 'owner', '081234567890', 'Fleksibel', 1, '{$now}', '{$now}'),
  ('Kasir Syaqil', 'kasir', '{$kasirHash}', 'cashier', '082123456789', 'Pagi', 1, '{$now}', '{$now}');

-- Seed default laundry services
INSERT IGNORE INTO `services` (`id`, `name`, `kind`, `price`, `unit`, `duration_hours`, `active`, `description`, `tone`, `symbol`) VALUES
  (1, 'Reguler', 'Pakaian', 6000, 'kg', NULL, 1, 'Laundry harian', 'blue', 'shirt'),
  (2, 'Ekspres 1 Hari', 'Pakaian', 10000, 'kg', 24, 1, 'Selesai maksimal 1 hari', 'amber', 'zap'),
  (3, 'Ekspres Jam', 'Pakaian', 14000, 'kg', NULL, 1, 'Prioritas paling cepat', 'red', 'timer');

-- Seed default business settings
INSERT IGNORE INTO `business_settings` (`key`, `value`, `group`, `created_at`, `updated_at`) VALUES
  ('business_name', 'Syaqil Laundry', 'general', '{$now}', '{$now}'),
  ('business_address', 'Jl. Raya Laundry No. 10', 'general', '{$now}', '{$now}'),
  ('business_phone', '081234567890', 'general', '{$now}', '{$now}'),
  ('qris_image', '', 'payment', '{$now}', '{$now}'),
  ('whatsapp_provider', 'mock', 'whatsapp', '{$now}', '{$now}'),
  ('whatsapp_api_key', '', 'whatsapp', '{$now}', '{$now}'),
  ('whatsapp_sender_number', '', 'whatsapp', '{$now}', '{$now}');
SQL;

file_put_contents($argv[1], $sql);
PHP

echo "==> Checking InfinityFree file size & inode limits..."
OVER_10M="$(find "$STAGE_DIR" -type f -size +10M)"
OVER_1M_PHP="$(find "$STAGE_DIR" -type f \( -name '*.php' -o -name '*.html' \) -size +1024k)"
if [ -n "$OVER_10M" ]; then
  echo "ERROR: File(s) exceed InfinityFree 10 MB limit:" >&2
  echo "$OVER_10M" >&2
  exit 1
fi
if [ -n "$OVER_1M_PHP" ]; then
  echo "ERROR: PHP/HTML file(s) exceed InfinityFree 1 MB limit:" >&2
  echo "$OVER_1M_PHP" >&2
  exit 1
fi

echo "==> Creating ZIP archive: $ZIP_FILE"
(cd "$STAGE_DIR" && zip -rq "$ZIP_FILE" . -x '*.DS_Store')

INODES="$(find "$STAGE_DIR" | wc -l)"
STAGE_SIZE="$(du -sh "$STAGE_DIR" | cut -f1)"
ZIP_SIZE="$(du -sh "$ZIP_FILE" | cut -f1)"
SQL_SIZE="$(du -sh "$SQL_FILE" | cut -f1)"

echo ""
echo "DONE — InfinityFree package ready:"
echo "  Folder htdocs : $STAGE_DIR ($STAGE_SIZE, $INODES inodes)"
echo "  ZIP archive   : $ZIP_FILE ($ZIP_SIZE)"
echo "  SQL import    : $SQL_FILE ($SQL_SIZE)"
