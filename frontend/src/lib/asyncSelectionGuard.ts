/** Guards asynchronous results that belong to a replaceable UI selection. */
export class AsyncSelectionGuard {
  private revision = 0;

  begin(): number {
    return ++this.revision;
  }

  invalidate(): void {
    this.revision += 1;
  }

  isCurrent(owner: number): boolean {
    return owner === this.revision;
  }
}
