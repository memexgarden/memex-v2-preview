# SvgRenderer Component

A reusable React component for rendering SVG files with dynamic color customization.

## Features

- Load SVG files from URLs
- Dynamically change stroke and fill colors
- Support for predefined and custom sizes
- Loading and error states
- Accessibility support with alt text
- TypeScript support

## Props

| Prop          | Type                     | Default    | Description                                                               |
| ------------- | ------------------------ | ---------- | ------------------------------------------------------------------------- |
| `src`         | `string`                 | -          | **Required.** URL to the SVG file                                         |
| `size`        | `SvgRendererSize`        | `'medium'` | Predefined size: 'extra small', 'small', 'medium', 'large', 'extra large' |
| `width`       | `string \| number`       | -          | Custom width (overrides size)                                             |
| `height`      | `string \| number`       | -          | Custom height (overrides size)                                            |
| `strokeColor` | `string \| SvgGradient`  | -          | Stroke color or gradient to apply to SVG elements                         |
| `fillColor`   | `string \| SvgGradient`  | -          | Fill color or gradient to apply to SVG elements                           |
| `alt`         | `string`                 | `''`       | Alt text for accessibility                                                |
| `className`   | `string`                 | -          | Additional CSS class name                                                 |
| `style`       | `React.CSSProperties`    | -          | Additional inline styles                                                  |
| `onLoad`      | `() => void`             | -          | Callback when SVG loads successfully                                      |
| `onError`     | `(error: Error) => void` | -          | Callback when SVG fails to load                                           |

## Usage Examples

### Basic Usage

```tsx
import { SvgRenderer } from '@/features/svg-renderer'

function MyComponent() {
    return <SvgRenderer src="/icons/heart.svg" size="medium" alt="Heart icon" />
}
```

### With Custom Colors

```tsx
<SvgRenderer
    src="/icons/star.svg"
    size="large"
    fillColor="#ff6b6b"
    strokeColor="#4ecdc4"
    alt="Colored star"
/>
```

### With Custom Dimensions

```tsx
<SvgRenderer
    src="/icons/logo.svg"
    width="100px"
    height="50px"
    alt="Company logo"
/>
```

### With Event Handlers

```tsx
<SvgRenderer
    src="/icons/download.svg"
    size="small"
    strokeColor="#007bff"
    onLoad={() => ()}
    onError={(error) => console.error('Failed to load SVG:', error)}
    alt="Download icon"
/>
```

### With Custom Styling

```tsx
<SvgRenderer
    src="/icons/arrow.svg"
    size="medium"
    fillColor="#333"
    className="my-custom-svg"
    style={{ cursor: 'pointer', margin: '10px' }}
    alt="Arrow icon"
/>
```

## Notes

- The component fetches SVG content from the provided URL
- Color changes are applied by modifying the SVG's attributes directly
- Only elements with existing stroke/fill attributes will be modified, or new attributes will be added
- The component handles loading and error states automatically
- For best performance, consider hosting SVG files on the same domain to avoid CORS issues
