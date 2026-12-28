// Something the person can be told, word for word.
export class UserError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
