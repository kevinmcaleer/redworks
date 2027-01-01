/** Backspace in an empty box takes the box away. */
export function clearedBy(remove: () => void, value: string) {
  return (event: React.KeyboardEvent) => {
    if (event.key !== 'Backspace' || value) return;
    event.preventDefault();
    remove();
  };
}
