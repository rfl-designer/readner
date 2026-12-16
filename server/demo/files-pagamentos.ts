// PR grande de demonstração (Laravel): 3 módulos de pós-venda + 4 arquivos compartilhados = 40 arquivos.
import type { FixtureFile } from "./files-loja.js";

interface Mod {
  key: string;
  Name: string; // classe
  name: string; // snake
  plural: string;
  window: string; // texto da regra
}

export const MODULES: Mod[] = [
  { key: "ref", Name: "Refund", name: "refund", plural: "refunds", window: "30 dias" },
  { key: "dsp", Name: "Chargeback", name: "chargeback", plural: "chargebacks", window: "120 dias" },
  { key: "stl", Name: "Settlement", name: "settlement", plural: "settlements", window: "7 dias" },
];

function moduleFiles(m: Mod): FixtureFile[] {
  const { Name, name, plural, window } = m;
  const F = (path: string, after: string): FixtureFile => ({ path, before: null, after });
  return [
    F(`routes/api/${plural}.php`, `<?php

use App\\Http\\Controllers\\${Name}Controller;
use Illuminate\\Support\\Facades\\Route;

Route::middleware(['auth:sanctum', 'ensure.${name}.window'])->group(function () {
    Route::post('/payments/{payment}/${plural}', [${Name}Controller::class, 'store']);
    Route::get('/${plural}/{${name}}', [${Name}Controller::class, 'show']);
});
`),
    F(`app/Http/Middleware/Ensure${Name}Window.php`, `<?php

namespace App\\Http\\Middleware;

use Closure;
use Illuminate\\Http\\Request;

class Ensure${Name}Window
{
    public function handle(Request $request, Closure $next)
    {
        $payment = $request->route('payment');
        $days = config('payments.${name}_window_days', ${window.split(" ")[0]});

        if ($payment && $payment->created_at->lt(now()->subDays($days))) {
            abort(422, 'Fora do prazo (${window}).');
        }

        return $next($request);
    }
}
`),
    F(`app/Http/Requests/Store${Name}Request.php`, `<?php

namespace App\\Http\\Requests;

use App\\Services\\Ledger;
use Illuminate\\Foundation\\Http\\FormRequest;

class Store${Name}Request extends FormRequest
{
    public function rules(Ledger $ledger): array
    {
        $balance = $ledger->balanceFor($this->route('payment'));

        return [
            'amount_cents' => ['required', 'integer', 'min:1', 'max:'.$balance],
            'reason' => ['required', 'string', 'min:5', 'max:500'],
        ];
    }
}
`),
    F(`app/Http/Controllers/${Name}Controller.php`, `<?php

namespace App\\Http\\Controllers;

use App\\Http\\Requests\\Store${Name}Request;
use App\\Http\\Resources\\${Name}Resource;
use App\\Models\\${Name};
use App\\Models\\Payment;
use App\\Services\\${Name}Service;

class ${Name}Controller extends Controller
{
    public function __construct(private ${Name}Service $service)
    {
    }

    public function store(Store${Name}Request $request, Payment $payment)
    {
        $${name} = $this->service->open($payment, $request->validated());

        return new ${Name}Resource($${name});
    }

    public function show(${Name} $${name})
    {
        return new ${Name}Resource($${name});
    }
}
`),
    F(`app/Http/Resources/${Name}Resource.php`, `<?php

namespace App\\Http\\Resources;

use Illuminate\\Http\\Resources\\Json\\JsonResource;

class ${Name}Resource extends JsonResource
{
    public function toArray($request): array
    {
        return [
            'id' => $this->id,
            'status' => $this->status,
            'amount_cents' => $this->amount_cents,
            'reason' => $this->reason,
            'created_at' => $this->created_at,
        ];
    }
}
`),
    F(`app/Services/${Name}Service.php`, `<?php

namespace App\\Services;

use App\\Events\\${Name}Opened;
use App\\Models\\${Name};
use App\\Models\\Payment;
use Illuminate\\Support\\Facades\\DB;

class ${Name}Service
{
    public function __construct(private Ledger $ledger)
    {
    }

    public function open(Payment $payment, array $data): ${Name}
    {
        return DB::transaction(function () use ($payment, $data) {
            $${name} = ${Name}::create([
                'payment_id' => $payment->id,
                'amount_cents' => $data['amount_cents'],
                'reason' => $data['reason'],
                'status' => 'open',
            ]);

            $payment->markAs('${name}_open');
            $this->ledger->record($payment, '${name}', -$data['amount_cents']);

            ${Name}Opened::dispatch($${name});

            return $${name};
        });
    }
}
`),
    F(`app/Models/${Name}.php`, `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class ${Name} extends Model
{
    protected $fillable = ['payment_id', 'amount_cents', 'reason', 'status'];

    public function payment()
    {
        return $this->belongsTo(Payment::class);
    }
}
`),
    F(`database/migrations/2026_12_1${MODULES.indexOf(m) + 1}_000000_create_${plural}_table.php`, `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::create('${plural}', function (Blueprint $table) {
            $table->id();
            $table->foreignId('payment_id')->constrained();
            $table->unsignedBigInteger('amount_cents');
            $table->string('reason', 500);
            $table->string('status')->index();
            $table->timestamps();
        });
    }
};
`),
    F(`app/Events/${Name}Opened.php`, `<?php

namespace App\\Events;

use App\\Models\\${Name};
use Illuminate\\Foundation\\Events\\Dispatchable;

class ${Name}Opened
{
    use Dispatchable;

    public function __construct(public ${Name} $${name})
    {
    }
}
`),
    F(`app/Listeners/Notify${Name}Opened.php`, `<?php

namespace App\\Listeners;

use App\\Events\\${Name}Opened;
use App\\Jobs\\Send${Name}Webhook;

class Notify${Name}Opened
{
    public function handle(${Name}Opened $event): void
    {
        Send${Name}Webhook::dispatch($event->${name}->id)->delay(now()->addSeconds(30));
    }
}
`),
    F(`app/Jobs/Send${Name}Webhook.php`, `<?php

namespace App\\Jobs;

use App\\Models\\${Name};
use Illuminate\\Bus\\Queueable;
use Illuminate\\Contracts\\Queue\\ShouldQueue;
use Illuminate\\Support\\Facades\\Http;

class Send${Name}Webhook implements ShouldQueue
{
    use Queueable;

    public int $tries = 3;

    public function __construct(public int $${name}Id)
    {
    }

    public function handle(): void
    {
        $${name} = ${Name}::findOrFail($this->${name}Id);

        Http::post(config('payments.webhook_url'), ['${name}' => $${name}->toArray()])->throw();
    }
}
`),
    F(`tests/Feature/${Name}Test.php`, `<?php

namespace Tests\\Feature;

use App\\Models\\Payment;
use Tests\\TestCase;

class ${Name}Test extends TestCase
{
    public function test_opens_${name}(): void
    {
        $payment = Payment::factory()->create();

        $this->actingAs($payment->user)
            ->postJson("/api/payments/{$payment->id}/${plural}", ['amount_cents' => 500, 'reason' => 'Motivo de teste'])
            ->assertCreated();
    }

    public function test_rejects_outside_window(): void
    {
        $payment = Payment::factory()->create(['created_at' => now()->subYear()]);

        $this->actingAs($payment->user)
            ->postJson("/api/payments/{$payment->id}/${plural}", ['amount_cents' => 500, 'reason' => 'Motivo de teste'])
            ->assertStatus(422);
    }
}
`),
  ];
}

const SHARED: FixtureFile[] = [
  {
    path: "app/Models/Payment.php",
    before: `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class Payment extends Model
{
    protected $fillable = ['user_id', 'amount_cents', 'status'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }
}
`,
    after: `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;

class Payment extends Model
{
    protected $fillable = ['user_id', 'amount_cents', 'status'];

    public function user()
    {
        return $this->belongsTo(User::class);
    }

    public function markAs(string $status): void
    {
        $this->forceFill(['status' => $status])->save();
    }
}
`,
  },
  {
    path: "app/Services/Ledger.php",
    before: null,
    after: `<?php

namespace App\\Services;

use App\\Models\\Payment;
use Illuminate\\Support\\Facades\\DB;

class Ledger
{
    public function balanceFor(Payment $payment): int
    {
        return $payment->amount_cents + (int) DB::table('ledger_entries')->where('payment_id', $payment->id)->sum('cents');
    }

    public function record(Payment $payment, string $kind, int $cents): void
    {
        DB::table('ledger_entries')->insert([
            'payment_id' => $payment->id,
            'kind' => $kind,
            'cents' => $cents,
            'created_at' => now(),
        ]);
    }
}
`,
  },
  {
    path: "app/Providers/EventServiceProvider.php",
    before: `<?php

namespace App\\Providers;

use Illuminate\\Foundation\\Support\\Providers\\EventServiceProvider as ServiceProvider;

class EventServiceProvider extends ServiceProvider
{
    protected $listen = [
    ];
}
`,
    after: `<?php

namespace App\\Providers;

use Illuminate\\Foundation\\Support\\Providers\\EventServiceProvider as ServiceProvider;

class EventServiceProvider extends ServiceProvider
{
    protected $listen = [
${MODULES.map((m) => `        \\App\\Events\\${m.Name}Opened::class => [\\App\\Listeners\\Notify${m.Name}Opened::class],`).join("\n")}
    ];
}
`,
  },
  {
    path: "config/payments.php",
    before: `<?php

return [
    'webhook_url' => env('PAYMENTS_WEBHOOK_URL'),
];
`,
    after: `<?php

return [
    'webhook_url' => env('PAYMENTS_WEBHOOK_URL'),
${MODULES.map((m) => `    '${m.name}_window_days' => ${m.window.split(" ")[0]},`).join("\n")}
];
`,
  },
];

export const PAGAMENTOS_FILES: FixtureFile[] = [...MODULES.flatMap(moduleFiles), ...SHARED];
