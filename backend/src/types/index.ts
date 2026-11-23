export interface User {
  id: string;
  username: string;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
  role: string;
  permissions: string[];
  isActive: boolean;
  department?: string | null;
  phoneNumber?: string | null;
  avatar?: string | null;
  lastLogin?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface UserSession {
  token: string;
  user: User;
}

export interface JwtPayload {
  userId: string;
  username: string;
  role: string;
  permissions: string[];
}
