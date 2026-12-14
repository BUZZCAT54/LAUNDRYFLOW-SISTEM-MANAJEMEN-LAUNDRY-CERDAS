<?php

namespace App\Providers;

use Illuminate\Support\Facades\Schema;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        //
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        // Stay within MyISAM utf8mb4 1000-byte index key limit on shared hosting (e.g. InfinityFree).
        Schema::defaultStringLength(191);
    }
}
