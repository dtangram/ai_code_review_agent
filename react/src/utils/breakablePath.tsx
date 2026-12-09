import { Fragment } from 'react';

/** A file path that wraps at its slashes on narrow screens, not mid-word */
export const BreakablePath = ({ path }: { path: string }): JSX.Element => (
  <>
    {path.split('/').map((part, index, parts) => (
      <Fragment key={`${index}-${part}`}>
        {part}
        {index < parts.length - 1 && (
          <>
            /<wbr />
          </>
        )}
      </Fragment>
    ))}
  </>
);
