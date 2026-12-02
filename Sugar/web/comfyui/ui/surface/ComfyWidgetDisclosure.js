/** Comfy's disclosure is open only when its current state is the boolean true. */
export function comfyAdvancedShown(node) {
    return node.showAdvanced === true;
}
/** Leave graph history, refresh and repeated-selection policy to the control that initiated the edit. */
export function setComfyAdvancedShown(node, shown) {
    node.showAdvanced = shown;
}
/** Keep the host's assignment and deletion semantics, including inherited accessors and thrown reads. */
export function withComfyAdvancedShown(node, inspect) {
    const owned = Object.prototype.hasOwnProperty.call(node, 'showAdvanced');
    const previous = node.showAdvanced;
    node.showAdvanced = true;
    try {
        return inspect();
    }
    finally {
        if (owned)
            node.showAdvanced = previous;
        else {
            delete node.showAdvanced;
            // Comfy 1.57 keeps the disclosure behind an accessor: the override was stored, not shadowed.
            if (node.showAdvanced !== previous)
                node.showAdvanced = previous;
        }
    }
}
/** Capture the node predicate before projecting its flags. Only an explicit false vetoes a widget. */
export function comfyNodeWidgetVisibility(node) {
    const predicate = node.isWidgetVisible;
    return (widget) => typeof predicate !== 'function' || predicate.call(node, widget) !== false;
}
/** LiteGraph DOM overlays first honor the widget's own veto, then consult the live node predicate. */
export function comfyDomWidgetVisible(node, widget) {
    const visible = widget.isVisible;
    if (typeof visible === 'function' && visible.call(widget) === false)
        return false;
    return comfyNodeWidgetVisibility(node)(widget);
}
