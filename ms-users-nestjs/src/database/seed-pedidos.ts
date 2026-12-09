import type { DataSource } from 'typeorm';
import { Menu } from '../menus/entities/menu.entity.js';
import { Modulo } from '../modulos/entities/modulo.entity.js';
import { RoleModulo } from '../modulos/entities/role-modulo.entity.js';
import { menuId } from './seed-administracion.js';

/*
 * Módulo Ventas: sección "pedidos" del frontend (sakai-react). Los roles
 * ADMIN y OPERADOR crean pedidos para cualquier usuario; CLIENTE, solo para
 * sí mismo. orders-service aplica estas reglas en el servidor.
 */
export async function seedPedidos(dataSource: DataSource, roleIds: string[]) {
  await dataSource.transaction(async manager => {
    const modulos = manager.getRepository(Modulo);
    await modulos.upsert({
      codigo: 'VENTAS',
      nombre: 'Ventas',
      descripcion: 'Pedidos con usuarios y productos validados',
      imagenUrl: null,
      estado: true,
      fechaEliminacion: null,
    }, ['codigo']);

    const { id: moduloId } = await modulos.findOneByOrFail({ codigo: 'VENTAS' });
    await manager.createQueryBuilder().insert().into(RoleModulo)
      .values(roleIds.map(roleId => ({ roleId, moduloId })))
      .orIgnore()
      .execute();

    const menus = manager.getRepository(Menu);
    const padreId = menuId(70);
    await menus.upsert({
      id: padreId, moduloId, padreId: null, label: 'Pedidos',
      icon: 'pi pi-fw pi-shopping-cart', url: null, orden: 0, estado: true,
    }, ['id']);
    await menus.upsert({
      id: menuId(71), moduloId, padreId, label: 'Gestión de pedidos',
      icon: 'pi pi-fw pi-list', url: '/?seccion=pedidos', orden: 0, estado: true,
    }, ['id']);
  });
}
