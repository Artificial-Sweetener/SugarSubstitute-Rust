/** Require two editable controls on the same active workflow when an action actually runs. */
export function availableDimensionPair(binding) {
    return binding.current?.() !== false && !binding.width.disabled() && !binding.height.disabled();
}
/** Restore attempted writes in reverse order if either native field rejects the pair. */
export function applyDimensionPair(binding, target) {
    if (!availableDimensionPair(binding))
        return false;
    const beforeWidth = binding.width.read();
    const beforeHeight = binding.height.read();
    if (typeof beforeWidth !== 'number' || typeof beforeHeight !== 'number')
        return false;
    const width = target === 'swap' ? beforeHeight : target.width;
    const height = target === 'swap' ? beforeWidth : target.height;
    const attempted = [];
    const rejected = new Error('The native dimension fields refused this change.');
    function apply(field, original, next) {
        if (original === next)
            return;
        if (!availableDimensionPair(binding))
            throw rejected;
        attempted.push({ field, original });
        if (field.write(next) === false) {
            attempted.pop();
            throw rejected;
        }
    }
    if (beforeWidth === width && beforeHeight === height)
        return true;
    let committed = false;
    const update = () => {
        try {
            apply(binding.width, beforeWidth, width);
            apply(binding.height, beforeHeight, height);
            committed = true;
        }
        catch (error) {
            const failures = [];
            for (const { field, original } of attempted.reverse()) {
                try {
                    if (field.write(original) === false)
                        failures.push(new Error('The native field refused restoration.'));
                }
                catch (failure) {
                    failures.push(failure);
                }
            }
            if (failures.length)
                throw new AggregateError([error, ...failures], 'Could not restore the original dimensions.', {
                    cause: error,
                });
            if (error === rejected)
                return;
            throw error;
        }
    };
    if (binding.edit)
        binding.edit(update);
    else
        update();
    return committed;
}
