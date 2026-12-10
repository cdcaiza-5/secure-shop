'use client';

import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from 'primereact/button';
import { Column } from 'primereact/column';
import { DataTable } from 'primereact/datatable';
import { Dialog } from 'primereact/dialog';
import { Dropdown } from 'primereact/dropdown';
import { InputNumber } from 'primereact/inputnumber';
import { InputTextarea } from 'primereact/inputtextarea';
import { Messages } from 'primereact/messages';
import { Tag } from 'primereact/tag';
import { BusyDialog, Notices } from '@/lib/feedback';
import { UserRecord } from '@/lib/new-user-fields';
import { api, collection } from '@/lib/users-api';

type OrderStatus = 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
type Product = { id: string; sku: string; nombre: string; precio_venta: string | number; stock: number; estado: boolean };
type OrderItem = { id: string; productId: string; productName: string; productSku: string; unitPrice: number; quantity: number; subtotal: number };
type Order = {
    id: string; userId: string; status: OrderStatus; observations: string | null; total: number; version: number;
    createdAt: string; updatedAt: string; integrityValid: boolean; items: OrderItem[];
};
type OrdersPage = { content: Order[]; page: { number: number; totalPages: number } };
type Finding = { orderId: string; userId: string; status: OrderStatus; total: number; createdAt: string; problems: string[] };
type IntegrityReport = { checkedAt: string; ordersChecked: number; ordersWithProblems: number; truncated: boolean; findings: Finding[] };
type Line = { key: number; productId: string | null; quantity: number };
type Action = { order: Order; next: OrderStatus | 'DELETE' };

const statusInfo: Record<OrderStatus, { label: string; severity: 'warning' | 'info' | 'success' | 'danger' }> = {
    PENDING: { label: 'Pendiente', severity: 'warning' },
    CONFIRMED: { label: 'Confirmado', severity: 'info' },
    COMPLETED: { label: 'Completado', severity: 'success' },
    CANCELLED: { label: 'Cancelado', severity: 'danger' }
};
const nextStatuses: Record<OrderStatus, OrderStatus[]> = {
    PENDING: ['CONFIRMED', 'CANCELLED'],
    CONFIRMED: ['COMPLETED', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: []
};
const actionLabels: Record<OrderStatus | 'DELETE', string> = {
    PENDING: 'Pendiente', CONFIRMED: 'Confirmar', COMPLETED: 'Completar', CANCELLED: 'Cancelar', DELETE: 'Eliminar'
};
const actionIcons: Record<OrderStatus | 'DELETE', string> = {
    PENDING: 'pi pi-clock', CONFIRMED: 'pi pi-check', COMPLETED: 'pi pi-check-circle', CANCELLED: 'pi pi-times', DELETE: 'pi pi-trash'
};

const money = new Intl.NumberFormat('es-EC', { style: 'currency', currency: 'USD' });
const dateTime = new Intl.DateTimeFormat('es-EC', { dateStyle: 'short', timeStyle: 'short' });
const shortId = (id: string) => id.slice(0, 8);
const ordersCount = (count: number) => `${count} ${count === 1 ? 'pedido' : 'pedidos'}`;

async function allOrders(path: string, signal: AbortSignal) {
    const rows: Order[] = [];
    for (let page = 0; ; page++) {
        const result = await api<OrdersPage>(`${path}?page=${page}&size=100`, { signal });
        rows.push(...result.content);
        if (page + 1 >= result.page.totalPages) return rows;
    }
}

async function allProducts(signal: AbortSignal) {
    const rows: Product[] = [];
    for (let page = 1; ; page++) {
        const result = await api<Product[]>(`/products/?page=${page}&limit=100`, { signal });
        rows.push(...result);
        if (result.length < 100) return rows;
    }
}

function StatusTag({ status }: { status: OrderStatus }) {
    return <Tag severity={statusInfo[status].severity} value={statusInfo[status].label} />;
}

function IntegrityTag({ valid }: { valid: boolean }) {
    return valid
        ? <Tag severity="success" icon="pi pi-verified" value="Verificada" />
        : <Tag severity="danger" icon="pi pi-exclamation-triangle" value="Alterada" />;
}

/**
 * Pedidos: los desplegables se llenan desde users_db (ms-users) y product_db
 * (product-service). El navegador solo envía userId, productId y quantity;
 * orders-service vuelve a validar todo y calcula precios y total.
 */
export function OrdersSection({ role }: { role: string }) {
    const staff = role === 'ADMIN' || role === 'OPERADOR';
    const admin = role === 'ADMIN';
    const [orders, setOrders] = useState<Order[]>([]);
    const [products, setProducts] = useState<Product[]>([]);
    const [users, setUsers] = useState<UserRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [revision, setRevision] = useState(0);
    const [creating, setCreating] = useState(false);
    const [userId, setUserId] = useState<string | null>(null);
    const [lines, setLines] = useState<Line[]>([{ key: 0, productId: null, quantity: 1 }]);
    const [observations, setObservations] = useState('');
    const [busy, setBusy] = useState(false);
    const [dialogError, setDialogError] = useState('');
    const [detail, setDetail] = useState<Order | null>(null);
    const [action, setAction] = useState<Action | null>(null);
    const [report, setReport] = useState<IntegrityReport | null>(null);
    const [checking, setChecking] = useState(false);
    const messages = useRef<Messages>(null);
    const nextKey = useRef(1);

    useEffect(() => {
        const controller = new AbortController();
        setLoading(true);
        setError('');
        Promise.all([
            allOrders(staff ? '/orders' : '/orders/me', controller.signal),
            allProducts(controller.signal),
            staff ? collection<UserRecord>('/users', controller.signal) : Promise.resolve([] as UserRecord[])
        ]).then(([orderRows, productRows, userRows]) => {
            setOrders(orderRows);
            setProducts(productRows);
            setUsers(userRows);
        }).catch(failure => {
            if (!controller.signal.aborted) setError((failure as Error).message);
        }).finally(() => {
            if (!controller.signal.aborted) setLoading(false);
        });
        return () => controller.abort();
    }, [staff, revision]);

    const userNames = useMemo(() => new Map(users.filter(user => user.id).map(user =>
        [user.id!, `${user.nombres ?? ''} ${user.apellidos ?? ''} (${user.username ?? '—'})`.trim()])), [users]);
    const userOptions = users.filter(user => user.id && user.estado !== false)
        .map(user => ({ label: userNames.get(user.id!)!, value: user.id! }));
    const productById = useMemo(() => new Map(products.map(product => [product.id, product])), [products]);
    const activeProducts = products.filter(product => product.estado);

    function productOptions(current: string | null) {
        const taken = new Set(lines.map(line => line.productId).filter(id => id && id !== current));
        return activeProducts.filter(product => !taken.has(product.id)).map(product => ({
            label: `${product.nombre} · ${product.sku} · ${money.format(Number(product.precio_venta))} · stock ${product.stock}`,
            value: product.id,
            disabled: product.stock < 1
        }));
    }

    const estimated = lines.reduce((sum, line) => {
        const product = line.productId ? productById.get(line.productId) : undefined;
        return product ? sum + Number(product.precio_venta) * line.quantity : sum;
    }, 0);

    function updateLine(key: number, change: Partial<Line>) {
        setLines(current => current.map(line => line.key === key ? { ...line, ...change } : line));
    }

    function openCreate() {
        setUserId(null);
        setLines([{ key: 0, productId: null, quantity: 1 }]);
        setObservations('');
        setDialogError('');
        setCreating(true);
    }

    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (staff && !userId) {
            setDialogError('Selecciona el usuario del pedido.');
            return;
        }
        const chosen = lines.filter(line => line.productId);
        if (!chosen.length) {
            setDialogError('Agrega al menos un producto.');
            return;
        }
        const short = chosen.map(line => productById.get(line.productId!)).find((product, index) =>
            product && chosen[index].quantity > product.stock);
        if (short) {
            setDialogError(`Stock insuficiente para «${short.nombre}» (disponible: ${short.stock}).`);
            return;
        }
        setBusy(true);
        setDialogError('');
        try {
            const order = await api<Order>('/orders', {
                method: 'POST',
                body: JSON.stringify({
                    userId: staff ? userId : undefined,
                    observations: observations.trim() || undefined,
                    items: chosen.map(line => ({ productId: line.productId, quantity: line.quantity }))
                })
            });
            setCreating(false);
            messages.current?.show({ severity: 'success', summary: `Pedido ${shortId(order.id)} registrado por ${money.format(order.total)}` });
            setRevision(value => value + 1);
        } catch (failure) {
            setDialogError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function applyAction() {
        if (!action) return;
        setBusy(true);
        setDialogError('');
        try {
            if (action.next === 'DELETE') {
                await api(`/orders/${action.order.id}`, { method: 'DELETE' });
            } else {
                await api(`/orders/${action.order.id}/status`, { method: 'PATCH', body: JSON.stringify({ status: action.next }) });
            }
            messages.current?.show({ severity: 'success', summary: `Pedido ${shortId(action.order.id)} actualizado` });
            setAction(null);
            setRevision(value => value + 1);
        } catch (failure) {
            setDialogError((failure as Error).message);
        } finally {
            setBusy(false);
        }
    }

    async function verifyIntegrity() {
        setChecking(true);
        try {
            setReport(await api<IntegrityReport>('/orders/integrity'));
        } catch (failure) {
            messages.current?.show({ severity: 'error', summary: (failure as Error).message });
        } finally {
            setChecking(false);
        }
    }

    // Un pedido con el sello roto queda congelado: el backend rechaza cualquier cambio (409),
    // así que solo se ofrece verlo. La limpieza la hace un DBA tras revisar la auditoría.
    const availableActions = (order: Order): (OrderStatus | 'DELETE')[] => order.integrityValid ? [
        ...(staff ? nextStatuses[order.status] : order.status === 'PENDING' ? ['CANCELLED' as const] : []),
        ...(admin ? ['DELETE' as const] : [])
    ] : [];

    return (
        <section className="card">
            <Messages ref={messages} />
            <BusyDialog visible={checking} label="Verificando pedidos contra users_db y product_db" />
            <div className="flex flex-wrap align-items-center justify-content-between gap-3 mb-4">
                <h1 className="text-3xl m-0">{staff ? 'Pedidos' : 'Mis pedidos'}</h1>
                <div className="flex flex-wrap gap-2">
                    {staff && <Button outlined icon="pi pi-shield" label="Verificación multibase" disabled={loading || checking}
                        onClick={() => void verifyIntegrity()} />}
                    <Button icon="pi pi-plus" label="Nuevo pedido" disabled={loading} onClick={openCreate} />
                </div>
            </div>
            <Notices text={error} />
            <DataTable value={orders} loading={loading} paginator rows={10} rowsPerPageOptions={[10, 20, 50]}
                emptyMessage="No hay pedidos registrados." stripedRows scrollable dataKey="id">
                <Column header="Pedido" body={(order: Order) => <code>{shortId(order.id)}</code>} />
                {staff && <Column header="Usuario" body={(order: Order) => userNames.get(order.userId)
                    ?? <span className="text-color-secondary">{order.userId}</span>} />}
                <Column field="createdAt" header="Fecha" sortable body={(order: Order) => dateTime.format(new Date(order.createdAt))} />
                <Column header="Productos" body={(order: Order) => order.items.length} />
                <Column field="total" header="Total" sortable body={(order: Order) => money.format(order.total)} />
                <Column header="Estado" body={(order: Order) => <StatusTag status={order.status} />} />
                <Column header="Integridad" body={(order: Order) => <IntegrityTag valid={order.integrityValid} />} />
                <Column header="Acciones" body={(order: Order) => (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 2.25rem)', gap: '0.25rem' }}>
                        <Button type="button" size="small" text rounded icon="pi pi-eye" style={{ width: '2.25rem', height: '2.25rem' }}
                            tooltip="Ver detalle" tooltipOptions={{ position: 'top' }}
                            aria-label={`Ver detalle del pedido ${shortId(order.id)}`} onClick={() => setDetail(order)} />
                        {availableActions(order).map(next => (
                            <Button key={next} type="button" size="small" text rounded icon={actionIcons[next]}
                                style={{ width: '2.25rem', height: '2.25rem' }}
                                tooltip={actionLabels[next]} tooltipOptions={{ position: 'top' }}
                                aria-label={`${actionLabels[next]} pedido ${shortId(order.id)}`}
                                severity={next === 'CANCELLED' || next === 'DELETE' ? 'danger' : undefined}
                                onClick={() => { setDialogError(''); setAction({ order, next }); }} />
                        ))}
                    </div>
                )} />
            </DataTable>

            <Dialog visible={creating} modal header="Nuevo pedido" onHide={() => { if (!busy) setCreating(false); }}
                closable={!busy} closeOnEscape={!busy} style={{ width: '48rem', maxWidth: '95vw' }}>
                <form className="flex flex-column gap-3" noValidate onSubmit={submit}>
                    <Notices text={dialogError} />
                    {staff ? (
                        <>
                            <label htmlFor="order-user">Usuario</label>
                            <Dropdown inputId="order-user" value={userId} options={userOptions} filter placeholder="Seleccionar usuario"
                                emptyMessage="No hay usuarios activos" emptyFilterMessage="Sin coincidencias"
                                onChange={event => setUserId(event.value)} />
                        </>
                    ) : <Notices severity="info" text="El pedido se registrará a tu nombre." />}
                    <span className="font-semibold">Productos</span>
                    {lines.map((line, index) => {
                        const product = line.productId ? productById.get(line.productId) : undefined;
                        return (
                            <div key={line.key} className="flex flex-wrap align-items-end gap-2">
                                <div className="flex flex-column gap-2 flex-1" style={{ minWidth: '16rem' }}>
                                    <label htmlFor={`order-product-${line.key}`}>Producto {index + 1}</label>
                                    <Dropdown inputId={`order-product-${line.key}`} value={line.productId} options={productOptions(line.productId)}
                                        optionDisabled="disabled" filter placeholder="Seleccionar producto"
                                        emptyMessage="No hay productos disponibles" emptyFilterMessage="Sin coincidencias"
                                        onChange={event => updateLine(line.key, { productId: event.value, quantity: 1 })} />
                                </div>
                                <div className="flex flex-column gap-2" style={{ width: '9rem' }}>
                                    <label htmlFor={`order-quantity-${line.key}`}>Cantidad</label>
                                    <InputNumber inputId={`order-quantity-${line.key}`} value={line.quantity} min={1}
                                        max={Math.max(1, Math.min(100, product?.stock ?? 100))} showButtons
                                        className="w-full" inputStyle={{ width: '100%', minWidth: 0 }}
                                        onValueChange={event => updateLine(line.key, { quantity: event.value ?? 1 })} />
                                </div>
                                <Button type="button" text severity="danger" icon="pi pi-times" aria-label={`Quitar producto ${index + 1}`}
                                    title="Quitar" disabled={lines.length === 1}
                                    onClick={() => setLines(current => current.filter(item => item.key !== line.key))} />
                            </div>
                        );
                    })}
                    <Button type="button" text icon="pi pi-plus" label="Agregar producto" className="align-self-start"
                        disabled={lines.length >= activeProducts.length}
                        onClick={() => setLines(current => [...current, { key: nextKey.current++, productId: null, quantity: 1 }])} />
                    <label htmlFor="order-observations">Observaciones</label>
                    <InputTextarea id="order-observations" value={observations} maxLength={500} rows={3} autoResize
                        onChange={event => setObservations(event.target.value)} />
                    <p className="m-0">Total estimado: <strong>{money.format(estimated)}</strong></p>
                    <small className="text-color-secondary">
                        orders-service vuelve a validar el usuario en users_db y cada producto en product_db, toma el precio del
                        catálogo y calcula el total definitivo.
                    </small>
                    <div className="flex justify-content-end gap-2">
                        <Button type="button" text icon="pi pi-times" label="Cancelar" disabled={busy} onClick={() => setCreating(false)} />
                        <Button type="submit" icon="pi pi-save" label="Registrar pedido" loading={busy} />
                    </div>
                </form>
            </Dialog>

            {action && (
                <Dialog visible modal header={action.next === 'DELETE' ? 'Confirmar eliminación' : 'Confirmar cambio de estado'}
                    onHide={() => { if (!busy) setAction(null); }} closable={!busy} style={{ width: '30rem', maxWidth: '95vw' }}>
                    <div className="flex flex-column gap-3">
                        <Notices text={dialogError} />
                        <p className="m-0">
                            {action.next === 'DELETE'
                                ? <>¿Eliminar (de forma lógica) el pedido <code>{shortId(action.order.id)}</code>?</>
                                : <>¿Cambiar el pedido <code>{shortId(action.order.id)}</code> de {statusInfo[action.order.status].label} a {statusInfo[action.next].label}?</>}
                        </p>
                        <div className="flex justify-content-end gap-2">
                            <Button type="button" text icon="pi pi-times" label="Volver" disabled={busy} onClick={() => setAction(null)} />
                            <Button type="button" icon="pi pi-check" label={actionLabels[action.next]} loading={busy}
                                severity={action.next === 'CANCELLED' || action.next === 'DELETE' ? 'danger' : undefined}
                                onClick={() => void applyAction()} />
                        </div>
                    </div>
                </Dialog>
            )}

            {detail && (
                <Dialog visible modal header={`Pedido ${shortId(detail.id)}`} onHide={() => setDetail(null)}
                    style={{ width: '52rem', maxWidth: '95vw' }}>
                    <div className="grid">
                        {([
                            ['Identificador', <code key="id">{detail.id}</code>],
                            ['Usuario', staff ? userNames.get(detail.userId) ?? detail.userId : 'Yo'],
                            ['Estado', <StatusTag key="status" status={detail.status} />],
                            ['Integridad', <IntegrityTag key="integrity" valid={detail.integrityValid} />],
                            ['Creado', dateTime.format(new Date(detail.createdAt))],
                            ['Actualizado', dateTime.format(new Date(detail.updatedAt))],
                            ['Observaciones', detail.observations || '—']
                        ] as [string, React.ReactNode][]).map(([label, value]) => (
                            <div key={label} className="col-12 md:col-6">
                                <span className="block text-color-secondary mb-1">{label}</span>
                                <span>{value}</span>
                            </div>
                        ))}
                    </div>
                    <DataTable value={detail.items} dataKey="id" stripedRows className="mt-3">
                        <Column field="productName" header="Producto" />
                        <Column field="productSku" header="SKU" />
                        <Column header="Precio unitario" body={(item: OrderItem) => money.format(item.unitPrice)} />
                        <Column field="quantity" header="Cantidad" />
                        <Column header="Subtotal" body={(item: OrderItem) => money.format(item.subtotal)} />
                    </DataTable>
                    <p className="text-right text-xl mt-3 mb-0">Total: <strong>{money.format(detail.total)}</strong></p>
                </Dialog>
            )}

            {report && (
                <Dialog visible modal header="Verificación multibase de pedidos" onHide={() => setReport(null)}
                    style={{ width: '56rem', maxWidth: '95vw' }}>
                    <p className="mt-0">
                        Se contrastaron {ordersCount(report.ordersChecked)} de <code>order_db</code> (MySQL) con <code>users_db</code> y{' '}
                        <code>product_db</code> (PostgreSQL) y con su sello HMAC.
                        {report.truncated && ' Solo se revisaron los pedidos más recientes.'}
                    </p>
                    <Notices severity={report.ordersWithProblems ? 'warn' : 'success'} text={report.ordersWithProblems
                        ? `${ordersCount(report.ordersWithProblems)} con inconsistencias.`
                        : 'Todos los pedidos son consistentes con usuarios, productos y su sello de integridad.'} />
                    {report.findings.length > 0 && (
                        <DataTable value={report.findings} dataKey="orderId" stripedRows>
                            <Column header="Pedido" body={(finding: Finding) => <code>{shortId(finding.orderId)}</code>} />
                            <Column header="Estado" body={(finding: Finding) => <StatusTag status={finding.status} />} />
                            <Column header="Total" body={(finding: Finding) => money.format(finding.total)} />
                            <Column header="Problemas" body={(finding: Finding) => (
                                <ul className="m-0 pl-3">{finding.problems.map(problem => <li key={problem}>{problem}</li>)}</ul>
                            )} />
                        </DataTable>
                    )}
                </Dialog>
            )}
        </section>
    );
}
