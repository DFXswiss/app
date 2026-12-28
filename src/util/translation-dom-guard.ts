// Browser page translation (Google Translate, Chrome's automatic translation) replaces the text nodes React
// rendered with its own <font> elements. React still holds the old nodes, so its next removeChild or insertBefore
// names a node that is no longer a child of its parent, and the browser throws a NotFoundError that unmounts the
// whole app (facebook/react#11538). The guard turns exactly those two calls into a warning and does nothing,
// which is what they would have achieved: the node is already gone from that parent. Every other call goes to
// the browser unchanged.
//
// Only the standalone app installs it, before React renders. The widget leaves Node.prototype alone: it belongs
// to the host page, not to us.

let installed = false;

export function installTranslationDomGuard(): void {
  if (installed) return;
  installed = true;

  const removeChild = Node.prototype.removeChild;
  Node.prototype.removeChild = function guardedRemoveChild<T extends Node>(this: Node, child: T): T {
    if (child.parentNode !== this) {
      console.warn('Ignored removeChild of a node that is not a child of this node (page translation?)', child, this);
      return child;
    }
    return removeChild.call(this, child) as T;
  };

  const insertBefore = Node.prototype.insertBefore;
  Node.prototype.insertBefore = function guardedInsertBefore<T extends Node>(
    this: Node,
    node: T,
    child: Node | null,
  ): T {
    if (child && child.parentNode !== this) {
      console.warn(
        'Ignored insertBefore with a reference node that is not a child of this node (page translation?)',
        child,
        this,
      );
      return node;
    }
    return insertBefore.call(this, node, child) as T;
  };
}
