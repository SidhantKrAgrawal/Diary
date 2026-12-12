export type AuthUser = {
  email: string;
  name: string | null;
  photo: string | null;
};

export class AuthRequiredError extends Error {
  constructor(message = 'Please sign in with Google again.') {
    super(message);
    this.name = 'AuthRequiredError';
  }
}
