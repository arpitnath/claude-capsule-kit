import { Blink as BaseBlink } from 'blink-query';

// blink-query reads before it writes inside one transaction. When two hooks do that at once,
// SQLite fails one with "database is locked" without waiting. Taking the write lock first makes it wait.
export class Blink extends BaseBlink {
  save(input) {
    return this.db.transaction(() => super.save(input)).immediate();
  }

  saveMany(inputs) {
    return this.db.transaction(() => super.saveMany(inputs)).immediate();
  }
}
