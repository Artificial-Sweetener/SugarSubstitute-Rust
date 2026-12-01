/** Values are captured for this render. A retained label callback reads the caller's current choices. */
export function comfyChoiceOptions(readChoices) {
    return {
        values: readChoices().map((choice) => choice.value),
        allowedValues: readChoices()
            .filter((choice) => !choice.blockers.length)
            .map((choice) => choice.value),
        getOptionLabel: (value) => readChoices().find((choice) => choice.value === value)?.label ?? value,
    };
}
/** Release a retained native combo without replacing its reactive options. */
export function clearComfyChoiceOptions(options) {
    options.values = [];
    options.allowedValues = [];
    delete options.getOptionLabel;
}
/** The model picker accepts only a native list of strings. */
export function hasComfyChoiceValues(options) {
    return (Array.isArray(options.values) &&
        !options.values.some((value) => typeof value !== 'string'));
}
/** An absent restriction admits the original order. An invalid explicit restriction admits no choices. */
export function allowedComfyChoices(current) {
    const values = hasComfyChoiceValues(current)
        ? current.values.filter((value) => typeof value === 'string')
        : [];
    if (!Object.prototype.hasOwnProperty.call(current, 'allowedValues'))
        return values;
    const allowed = current.allowedValues;
    return Array.isArray(allowed) && allowed.every((value) => typeof value === 'string')
        ? values.filter((value) => allowed.includes(value))
        : [];
}
/** Call the native label provider with its options receiver and retain unknown values as labels. */
export function comfyChoiceLabel(current, value) {
    const label = typeof current.getOptionLabel === 'function' ? current.getOptionLabel(value) : value;
    return typeof label === 'string' ? label : value;
}
