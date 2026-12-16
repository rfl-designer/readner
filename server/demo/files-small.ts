import type { FixtureFile } from "./files-loja.js";

export const AUTH_FILES: FixtureFile[] = [
  {
    path: "app/Http/Controllers/AuthController.php",
    before: `<?php

namespace App\\Http\\Controllers;

use App\\Models\\User;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Hash;
use Illuminate\\Validation\\ValidationException;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $user = User::where('email', $data['email'])->first();

        if (! $user || ! Hash::check($data['password'], $user->password)) {
            throw ValidationException::withMessages([
                'email' => ['Credenciais inválidas.'],
            ]);
        }

        return ['token' => $user->createToken('api')->plainTextToken];
    }
}
`,
    after: `<?php

namespace App\\Http\\Controllers;

use App\\Models\\User;
use Illuminate\\Http\\Request;
use Illuminate\\Support\\Facades\\Hash;
use Illuminate\\Support\\Facades\\RateLimiter;
use Illuminate\\Validation\\ValidationException;

class AuthController extends Controller
{
    public function login(Request $request)
    {
        $data = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);

        $key = 'login:' . strtolower($data['email']) . '|' . $request->ip();

        if (RateLimiter::tooManyAttempts($key, 5)) {
            throw ValidationException::withMessages([
                'email' => ['Muitas tentativas. Tente de novo em ' . RateLimiter::availableIn($key) . 's.'],
            ]);
        }

        $user = User::where('email', $data['email'])->first();

        if (! $user || ! Hash::check($data['password'], $user->password)) {
            RateLimiter::hit($key, 60);

            throw ValidationException::withMessages([
                'email' => ['Credenciais inválidas.'],
            ]);
        }

        RateLimiter::clear($key);

        return ['token' => $user->createToken('api')->plainTextToken];
    }
}
`,
  },
  {
    path: "tests/Feature/LoginThrottleTest.php",
    before: null,
    after: `<?php

namespace Tests\\Feature;

use App\\Models\\User;
use Illuminate\\Foundation\\Testing\\RefreshDatabase;
use Tests\\TestCase;

class LoginThrottleTest extends TestCase
{
    use RefreshDatabase;

    public function test_blocks_after_five_failed_attempts(): void
    {
        $user = User::factory()->create();

        foreach (range(1, 5) as $_) {
            $this->postJson('/api/login', ['email' => $user->email, 'password' => 'errada'])
                ->assertStatus(422);
        }

        $this->postJson('/api/login', ['email' => $user->email, 'password' => 'errada'])
            ->assertJsonValidationErrors('email');
    }
}
`,
  },
];

export const PAINEL_FILES: FixtureFile[] = [
  {
    path: "src/hooks/useOrders.ts",
    before: `import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Order } from "../types";

export function useOrders(page = 1) {
  return useQuery({
    queryKey: ["orders", page],
    queryFn: () => api.get<Order[]>("/orders", { params: { page } }),
  });
}
`,
    after: `import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Order, OrderStatus } from "../types";

export function useOrders(page = 1, status?: OrderStatus) {
  return useQuery({
    queryKey: ["orders", page, status ?? "all"],
    queryFn: () => api.get<Order[]>("/orders", { params: { page, status } }),
    placeholderData: (prev) => prev,
  });
}
`,
  },
  {
    path: "src/components/StatusFilter.tsx",
    before: null,
    after: `import type { OrderStatus } from "../types";

const OPTIONS: { value: OrderStatus | undefined; label: string }[] = [
  { value: undefined, label: "Todos" },
  { value: "pending", label: "Pendentes" },
  { value: "paid", label: "Pagos" },
  { value: "shipped", label: "Enviados" },
  { value: "cancelled", label: "Cancelados" },
];

interface Props {
  value?: OrderStatus;
  onChange: (value?: OrderStatus) => void;
}

export function StatusFilter({ value, onChange }: Props) {
  return (
    <div role="tablist" className="status-filter">
      {OPTIONS.map((o) => (
        <button
          key={o.label}
          role="tab"
          aria-selected={o.value === value}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
`,
  },
  {
    path: "src/pages/OrdersPage.tsx",
    before: `import { useState } from "react";
import { useOrders } from "../hooks/useOrders";
import { OrdersTable } from "../components/OrdersTable";

export function OrdersPage() {
  const [page, setPage] = useState(1);
  const { data, isLoading } = useOrders(page);

  if (isLoading) return <p>Carregando…</p>;

  return (
    <section>
      <h1>Pedidos</h1>
      <OrdersTable orders={data ?? []} />
      <button onClick={() => setPage((p) => p + 1)}>Próxima</button>
    </section>
  );
}
`,
    after: `import { useState } from "react";
import { useOrders } from "../hooks/useOrders";
import { OrdersTable } from "../components/OrdersTable";
import { StatusFilter } from "../components/StatusFilter";
import type { OrderStatus } from "../types";

export function OrdersPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<OrderStatus>();
  const { data, isLoading } = useOrders(page, status);

  const changeStatus = (next?: OrderStatus) => {
    setStatus(next);
    setPage(1);
  };

  if (isLoading) return <p>Carregando…</p>;

  return (
    <section>
      <h1>Pedidos</h1>
      <StatusFilter value={status} onChange={changeStatus} />
      <OrdersTable orders={data ?? []} />
      <button onClick={() => setPage((p) => p + 1)}>Próxima</button>
    </section>
  );
}
`,
  },
  {
    path: "src/components/StatusFilter.test.tsx",
    before: null,
    after: `import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { StatusFilter } from "./StatusFilter";

it("chama onChange com o status escolhido", () => {
  const onChange = vi.fn();
  render(<StatusFilter onChange={onChange} />);

  fireEvent.click(screen.getByRole("tab", { name: "Pagos" }));

  expect(onChange).toHaveBeenCalledWith("paid");
});
`,
  },
];
