import { featureDefinitions } from '../../../prompt_editor/PromptEditorPreferences.js';
import { row } from '../SettingsLayoutRows.js';
/** Bind the registered feature to its settings surface. */
export function promptFeatureSetting(id) {
    const section = id === 'danbooru_url_import' ? 'danbooru' : 'features';
    return `prompt_editing.${section}.${id}`;
}
/** Associate presentation copy and icon with a declared feature. */
const featureRow = (id, description, icon) => row(promptFeatureSetting(id), featureDefinitions.find((feature) => feature.id === id)?.label ?? id, description, icon, undefined, ['prompt', 'editor', 'feature', id]);
/** The page's place in the navigation, its text, and its sections' rows. */
export const promptEditingPage = {
    id: 'prompt_editing',
    title: 'Prompt Editing',
    subtitle: 'Prompt editor behavior and authoring support.',
    icon: 'text-effects-sparkle',
    searchable: true,
    sections: [
        {
            id: 'interaction',
            title: 'Interaction',
            rows: [
                row('prompt_editing.interaction.wheel_hover', 'Wheel adjust after hover', 'When off, click or focus a control before the mouse wheel can change it.', 'cursor-hover', undefined, ['wheel', 'hover', 'mouse', 'scroll', 'focus']),
            ],
        },
        {
            id: 'features',
            title: 'Editor features',
            rows: [
                featureRow('emphasis', 'Adjust weighted prompt text and show emphasis controls.', 'text-effects-sparkle'),
                featureRow('wildcard_syntax', 'Highlight and resolve wildcard tokens.', 'braces-variable'),
                featureRow('wildcard_autocomplete', 'Suggest wildcard completions while editing prompts.', 'text-bullet-list-square-sparkle'),
                featureRow('autocomplete_ghost_text', 'Preview the selected autocomplete suffix inline while editing prompts.', 'text-field'),
                featureRow('lora_syntax', 'Parse and decorate Prompt Control LoRA schedule tokens in prompts.', 'tag-multiple'),
                featureRow('lora_autocomplete', 'Suggest LoRA names from the model catalog while editing prompts.', 'tag-search'),
                row('prompt_editing.features.filter_lora_completions', 'Filter LoRA autocomplete by model compatibility', 'While typing, suggest LoRAs compatible with the current model. Show all when the model is unknown.', 'tag-search', undefined, ['prompt', 'autocomplete', 'LoRA', 'compatibility']),
                featureRow('lora_picker', 'Insert Prompt Control LoRA schedule tokens from the prompt menu.', 'panel-right-cursor'),
                featureRow('lora_trigger_words', 'Suggest trigger words for LoRAs that affect this prompt.', 'text-asterisk'),
                featureRow('segment_reorder', 'Reorder prompt lines and comma-separated prompt segments.', 'reorder'),
                featureRow('spellcheck', 'Underline prompt prose spelling issues and offer corrections.', 'text-grammar-checkmark'),
                featureRow('duplicate_segment_diagnostics', 'Underline repeated prompt segments and offer cleanup actions.', 'text-bullet-list-square-warning'),
            ],
        },
        {
            id: 'autocomplete',
            title: 'Autocomplete',
            rows: [
                row('prompt_editing.autocomplete.manage_lists', 'Manage autocomplete lists', 'Add custom tags and hide unwanted tag suggestions.', 'folder-open', undefined, ['autocomplete', 'custom', 'censor', 'tags', 'suggestions']),
            ],
        },
        {
            id: 'wildcards',
            title: 'Wildcards',
            rows: [
                row('prompt_editing.wildcards.resolve', 'Resolve wildcards on generation', 'Expand wildcard prompt text before sending queued workflows to Comfy.', 'wand', undefined, ['wildcard', 'prompt', 'generation', 'resolve']),
                row('prompt_editing.wildcards.manage', 'Manage wildcards', 'Wildcards are .txt and .csv files in the sugar/wildcards folder of your ComfyUI user folder. A prompt names one as {colors}, {people/hair}, {csv:people:hair} or {colors|tag}, and each run picks from it with the run’s seed.', 'folder-open', undefined, ['wildcard', 'folder', 'refresh', 'prompt']),
            ],
        },
        {
            id: 'danbooru',
            title: 'Danbooru prompt integration',
            rows: [
                featureRow('danbooru_url_import', 'Paste supported Danbooru post or image URLs as prompt tags.', 'link-edit'),
            ],
        },
    ],
};
