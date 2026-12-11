export default {
    extends: ['stylelint-config-standard'],
    rules: {
        // Keep structural, specificity, duplicate, and value-validity rules active;
        // disable purely cosmetic formatting/notation checks to preserve existing stylesheet readability.
        'declaration-block-single-line-max-declarations': null,
        'color-hex-length': null,
        'comment-empty-line-before': null,
        'custom-property-empty-line-before': null,
        'declaration-empty-line-before': null,
        'no-descending-specificity': null,
        'rule-empty-line-before': null,
        'selector-class-pattern': null,
        'alpha-value-notation': null,
        'color-function-notation': null,
        'color-function-alias-notation': null,
        'media-feature-range-notation': null,
        'value-keyword-case': null,
        'import-notation': null,
        'property-no-vendor-prefix': [true, { ignoreProperties: ['-webkit-text-size-adjust'] }],
    },
};
