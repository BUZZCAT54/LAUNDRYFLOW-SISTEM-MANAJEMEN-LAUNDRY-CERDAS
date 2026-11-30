<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Expand business_settings.value from TEXT (64 KB) to LONGTEXT so embedded
     * base64 images (QRIS and business logo up to 2 MB) persist without truncation.
     */
    public function up(): void
    {
        if (Schema::hasTable('business_settings') && in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::statement('ALTER TABLE `business_settings` MODIFY `value` LONGTEXT NULL');
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('business_settings') && in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::statement('ALTER TABLE `business_settings` MODIFY `value` TEXT NULL');
        }
    }
};
