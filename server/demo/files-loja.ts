// Arquivos fictícios da PR de demonstração (Laravel). `before` null = arquivo novo.
export interface FixtureFile {
  path: string;
  before: string | null;
  after: string;
}

export const LOJA_FILES: FixtureFile[] = [
  {
    path: "routes/api.php",
    before: `<?php

use App\\Http\\Controllers\\AuthController;
use App\\Http\\Controllers\\OrderController;
use Illuminate\\Support\\Facades\\Route;

Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:10,1');

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/orders', [OrderController::class, 'index']);
    Route::get('/orders/{order}', [OrderController::class, 'show']);
    Route::post('/orders', [OrderController::class, 'store']);
});
`,
    after: `<?php

use App\\Http\\Controllers\\AuthController;
use App\\Http\\Controllers\\OrderController;
use App\\Http\\Middleware\\EnsureOrderOwner;
use Illuminate\\Support\\Facades\\Route;

Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:10,1');

Route::middleware('auth:sanctum')->group(function () {
    Route::get('/orders', [OrderController::class, 'index']);
    Route::get('/orders/{order}', [OrderController::class, 'show']);
    Route::post('/orders', [OrderController::class, 'store']);

    Route::post('/orders/{order}/cancel', [OrderController::class, 'cancel'])
        ->middleware(EnsureOrderOwner::class);
});
`,
  },
  {
    path: "app/Http/Middleware/EnsureOrderOwner.php",
    before: null,
    after: `<?php

namespace App\\Http\\Middleware;

use Closure;
use Illuminate\\Http\\Request;

class EnsureOrderOwner
{
    public function handle(Request $request, Closure $next)
    {
        $order = $request->route('order');

        if ($order->user_id !== $request->user()->id) {
            abort(403, 'Este pedido não pertence a você.');
        }

        return $next($request);
    }
}
`,
  },
  {
    path: "app/Http/Requests/CancelOrderRequest.php",
    before: null,
    after: `<?php

namespace App\\Http\\Requests;

use Illuminate\\Foundation\\Http\\FormRequest;

class CancelOrderRequest extends FormRequest
{
    public function authorize(): bool
    {
        return true;
    }

    public function rules(): array
    {
        return [
            'reason' => ['required', 'string', 'min:5', 'max:500'],
            'refund_to_wallet' => ['sometimes', 'boolean'],
        ];
    }
}
`,
  },
  {
    path: "app/Http/Controllers/OrderController.php",
    before: `<?php

namespace App\\Http\\Controllers;

use App\\Http\\Requests\\StoreOrderRequest;
use App\\Http\\Resources\\OrderResource;
use App\\Models\\Order;
use App\\Services\\CheckoutService;

class OrderController extends Controller
{
    public function __construct(private CheckoutService $checkout)
    {
    }

    public function index()
    {
        return OrderResource::collection(
            auth()->user()->orders()->latest()->paginate(20)
        );
    }

    public function show(Order $order)
    {
        return new OrderResource($order->load('items'));
    }

    public function store(StoreOrderRequest $request)
    {
        $order = $this->checkout->place($request->user(), $request->validated());

        return (new OrderResource($order))->response()->setStatusCode(201);
    }
}
`,
    after: `<?php

namespace App\\Http\\Controllers;

use App\\Http\\Requests\\CancelOrderRequest;
use App\\Http\\Requests\\StoreOrderRequest;
use App\\Http\\Resources\\OrderResource;
use App\\Models\\Order;
use App\\Services\\CheckoutService;
use App\\Services\\OrderCancellationService;

class OrderController extends Controller
{
    public function __construct(
        private CheckoutService $checkout,
        private OrderCancellationService $cancellation,
    ) {
    }

    public function index()
    {
        return OrderResource::collection(
            auth()->user()->orders()->latest()->paginate(20)
        );
    }

    public function show(Order $order)
    {
        return new OrderResource($order->load('items'));
    }

    public function store(StoreOrderRequest $request)
    {
        $order = $this->checkout->place($request->user(), $request->validated());

        return (new OrderResource($order))->response()->setStatusCode(201);
    }

    public function cancel(CancelOrderRequest $request, Order $order)
    {
        $order = $this->cancellation->cancel(
            $order,
            $request->string('reason'),
            $request->boolean('refund_to_wallet'),
        );

        return new OrderResource($order);
    }
}
`,
  },
  {
    path: "app/Services/OrderCancellationService.php",
    before: null,
    after: `<?php

namespace App\\Services;

use App\\Events\\OrderCancelled;
use App\\Exceptions\\OrderNotCancellable;
use App\\Models\\Order;
use Illuminate\\Support\\Facades\\DB;

class OrderCancellationService
{
    public function cancel(Order $order, string $reason, bool $refundToWallet = false): Order
    {
        if (! $order->isCancellable()) {
            throw new OrderNotCancellable($order);
        }

        return DB::transaction(function () use ($order, $reason, $refundToWallet) {
            $order->forceFill([
                'status' => Order::STATUS_CANCELLED,
                'cancelled_at' => now(),
                'cancellation_reason' => $reason,
            ])->save();

            OrderCancelled::dispatch($order, $refundToWallet);

            return $order->refresh();
        });
    }
}
`,
  },
  {
    path: "app/Models/Order.php",
    before: `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;
use Illuminate\\Database\\Eloquent\\Relations\\HasMany;

class Order extends Model
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_PAID = 'paid';
    public const STATUS_SHIPPED = 'shipped';

    protected $guarded = [];

    public function items(): HasMany
    {
        return $this->hasMany(OrderItem::class);
    }
}
`,
    after: `<?php

namespace App\\Models;

use Illuminate\\Database\\Eloquent\\Model;
use Illuminate\\Database\\Eloquent\\Relations\\HasMany;

class Order extends Model
{
    public const STATUS_PENDING = 'pending';
    public const STATUS_PAID = 'paid';
    public const STATUS_SHIPPED = 'shipped';
    public const STATUS_CANCELLED = 'cancelled';

    protected $guarded = [];

    protected $casts = [
        'cancelled_at' => 'datetime',
    ];

    public function items(): HasMany
    {
        return $this->hasMany(OrderItem::class);
    }

    public function isCancellable(): bool
    {
        return in_array($this->status, [self::STATUS_PENDING, self::STATUS_PAID], true);
    }
}
`,
  },
  {
    path: "database/migrations/2026_12_10_120000_add_cancellation_to_orders_table.php",
    before: null,
    after: `<?php

use Illuminate\\Database\\Migrations\\Migration;
use Illuminate\\Database\\Schema\\Blueprint;
use Illuminate\\Support\\Facades\\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->timestamp('cancelled_at')->nullable()->after('shipped_at');
            $table->string('cancellation_reason', 500)->nullable()->after('cancelled_at');
            $table->index(['status', 'cancelled_at']);
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->dropIndex(['status', 'cancelled_at']);
            $table->dropColumn(['cancelled_at', 'cancellation_reason']);
        });
    }
};
`,
  },
  {
    path: "app/Events/OrderCancelled.php",
    before: null,
    after: `<?php

namespace App\\Events;

use App\\Models\\Order;
use Illuminate\\Foundation\\Events\\Dispatchable;

class OrderCancelled
{
    use Dispatchable;

    public function __construct(
        public Order $order,
        public bool $refundToWallet = false,
    ) {
    }
}
`,
  },
  {
    path: "app/Providers/EventServiceProvider.php",
    before: `<?php

namespace App\\Providers;

use App\\Events\\OrderPlaced;
use App\\Listeners\\ReserveStock;
use Illuminate\\Foundation\\Support\\Providers\\EventServiceProvider as ServiceProvider;

class EventServiceProvider extends ServiceProvider
{
    protected $listen = [
        OrderPlaced::class => [
            ReserveStock::class,
        ],
    ];
}
`,
    after: `<?php

namespace App\\Providers;

use App\\Events\\OrderCancelled;
use App\\Events\\OrderPlaced;
use App\\Listeners\\RefundPayment;
use App\\Listeners\\ReserveStock;
use App\\Listeners\\RestockItems;
use App\\Listeners\\ScheduleCancellationEmail;
use Illuminate\\Foundation\\Support\\Providers\\EventServiceProvider as ServiceProvider;

class EventServiceProvider extends ServiceProvider
{
    protected $listen = [
        OrderPlaced::class => [
            ReserveStock::class,
        ],
        OrderCancelled::class => [
            RefundPayment::class,
            RestockItems::class,
            ScheduleCancellationEmail::class,
        ],
    ];
}
`,
  },
  {
    path: "app/Listeners/RefundPayment.php",
    before: null,
    after: `<?php

namespace App\\Listeners;

use App\\Events\\OrderCancelled;
use App\\Services\\PaymentGateway;
use App\\Services\\WalletService;

class RefundPayment
{
    public function __construct(
        private PaymentGateway $gateway,
        private WalletService $wallet,
    ) {
    }

    public function handle(OrderCancelled $event): void
    {
        $order = $event->order;

        if ($order->status !== 'cancelled' || ! $order->payment_id) {
            return;
        }

        if ($event->refundToWallet) {
            $this->wallet->credit($order->user_id, $order->total_cents);
            return;
        }

        $this->gateway->refund($order->payment_id, $order->total_cents);
    }
}
`,
  },
  {
    path: "app/Listeners/RestockItems.php",
    before: null,
    after: `<?php

namespace App\\Listeners;

use App\\Events\\OrderCancelled;
use App\\Models\\Product;

class RestockItems
{
    public function handle(OrderCancelled $event): void
    {
        foreach ($event->order->items as $item) {
            $product = Product::find($item->product_id);
            $product->stock = $product->stock + $item->quantity;
            $product->save();
        }
    }
}
`,
  },
  {
    path: "app/Listeners/ScheduleCancellationEmail.php",
    before: null,
    after: `<?php

namespace App\\Listeners;

use App\\Events\\OrderCancelled;
use App\\Jobs\\SendCancellationEmail;

class ScheduleCancellationEmail
{
    public function handle(OrderCancelled $event): void
    {
        SendCancellationEmail::dispatch($event->order->id)->delay(now()->addMinute());
    }
}
`,
  },
  {
    path: "app/Jobs/SendCancellationEmail.php",
    before: null,
    after: `<?php

namespace App\\Jobs;

use App\\Mail\\OrderCancelledMail;
use App\\Models\\Order;
use Illuminate\\Contracts\\Queue\\ShouldQueue;
use Illuminate\\Foundation\\Bus\\Dispatchable;
use Illuminate\\Foundation\\Queue\\Queueable;
use Illuminate\\Support\\Facades\\Mail;

class SendCancellationEmail implements ShouldQueue
{
    use Dispatchable, Queueable;

    public int $tries = 3;

    public function __construct(public int $orderId)
    {
    }

    public function handle(): void
    {
        $order = Order::with('user')->findOrFail($this->orderId);

        Mail::to($order->user->email)->send(new OrderCancelledMail($order));
    }
}
`,
  },
  {
    path: "tests/Feature/CancelOrderTest.php",
    before: null,
    after: `<?php

namespace Tests\\Feature;

use App\\Events\\OrderCancelled;
use App\\Models\\Order;
use App\\Models\\User;
use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Illuminate\\Support\\Facades\\Event;
use Tests\\TestCase;

class CancelOrderTest extends TestCase
{
    use RefreshDatabase;

    public function test_owner_can_cancel_a_paid_order(): void
    {
        Event::fake([OrderCancelled::class]);
        $user = User::factory()->create();
        $order = Order::factory()->for($user)->create(['status' => Order::STATUS_PAID]);

        $this->actingAs($user)
            ->postJson("/api/orders/{$order->id}/cancel", ['reason' => 'Comprei por engano'])
            ->assertOk()
            ->assertJsonPath('data.status', 'cancelled');

        Event::assertDispatched(OrderCancelled::class);
    }

    public function test_other_user_gets_403(): void
    {
        $order = Order::factory()->create(['status' => Order::STATUS_PAID]);

        $this->actingAs(User::factory()->create())
            ->postJson("/api/orders/{$order->id}/cancel", ['reason' => 'Teste de acesso'])
            ->assertForbidden();
    }
}
`,
  },
];

// Arquivos que existem na base, mas a PR não altera (nós de contexto).
export const LOJA_CONTEXT: Record<string, string> = {
  "app/Services/PaymentGateway.php": `<?php

namespace App\\Services;

use Illuminate\\Support\\Facades\\Http;

class PaymentGateway
{
    public function refund(string $paymentId, int $amountCents): void
    {
        Http::withToken(config('services.gateway.key'))
            ->post(config('services.gateway.url') . "/payments/{$paymentId}/refund", [
                'amount' => $amountCents,
            ])
            ->throw();
    }
}
`,
};
