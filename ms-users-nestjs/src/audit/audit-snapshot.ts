import { User } from '../users/entities/user.entity.js';

export function userAuditSnapshot(user: User): Record<string, unknown> {
  return {
    id: user.id,
    cedula: user.cedula,
    nombres: user.nombres,
    apellidos: user.apellidos,
    fechaNacimiento: user.fechaNacimiento,
    username: user.username,
    email: user.email,
    telefono: user.telefono,
    estado: user.estado,
  };
}