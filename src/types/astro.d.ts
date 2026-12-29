import type { AuthContext } from '@/server/services/auth-service';

declare global {
  namespace App {
    interface Locals {
      requestId: string;
      auth: AuthContext | null;
    }
  }
}

export {};
