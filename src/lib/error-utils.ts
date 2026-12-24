// Shared helpers for narrowing `catch (err)` blocks without resorting to
// `catch (err: any)`. Firebase Auth/Firestore/Storage throw FirebaseError
// (which has .code and .message); anything else that lands in a catch
// block is typed `unknown`, so these narrow it safely either way.
import { FirebaseError } from 'firebase/app';

export function getErrorMessage(err: unknown, fallback: string): string {
  if (err instanceof FirebaseError) return err.message || fallback;
  if (err instanceof Error) return err.message || fallback;
  return fallback;
}

export function getErrorCode(err: unknown): string | undefined {
  if (err instanceof FirebaseError) return err.code;
  return undefined;
}
