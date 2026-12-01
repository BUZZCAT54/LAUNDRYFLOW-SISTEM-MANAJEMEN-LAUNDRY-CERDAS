<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Add 'Dibatalkan' to orders.status ENUM and synchronize existing cancelled orders.
     */
    public function up(): void
    {
        if (Schema::hasTable('orders')) {
            if (in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
                DB::statement("ALTER TABLE `orders` MODIFY `status` ENUM('Diterima','Diproses','Selesai','Diambil','Dibatalkan') NOT NULL DEFAULT 'Diterima'");
            }

            DB::table('orders')
                ->where('status', '!=', 'Dibatalkan')
                ->where('notes', 'like', '%[DIBATALKAN:%')
                ->update(['status' => 'Dibatalkan']);
        }
    }

    public function down(): void
    {
        if (Schema::hasTable('orders') && in_array(DB::getDriverName(), ['mysql', 'mariadb'], true)) {
            DB::table('orders')->where('status', 'Dibatalkan')->update(['status' => 'Diterima']);
            DB::statement("ALTER TABLE `orders` MODIFY `status` ENUM('Diterima','Diproses','Selesai','Diambil') NOT NULL DEFAULT 'Diterima'");
        }
    }
};
