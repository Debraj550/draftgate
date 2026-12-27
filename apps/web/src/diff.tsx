import type { DiffLine, FileDiff, ReviewFlag } from '@draftgate/core/state'

const signs = { add: '+', remove: '−', context: '' }
const spoken = { add: 'Added', remove: 'Removed', context: '' }

function Line({ line, flagged }: { line: DiffLine; flagged: boolean }) {
  return (
    <tr className={`${line.kind}${flagged ? ' flagged' : ''}`}>
      <td className="number">{line.before}</td>
      <td className="number">{line.after}</td>
      <td className="sign">
        <span aria-hidden="true">{signs[line.kind]}</span>
        <span className="sr-only">{spoken[line.kind]}</span>
      </td>
      <td className="code">{line.text || '\u200b'}</td>
    </tr>
  )
}

function File({ file, flags }: { file: FileDiff; flags: ReviewFlag[] }) {
  const flaggedLines = new Set(flags.map(({ line }) => line))
  return (
    <details className="file" open>
      <summary>
        <span className="path">{file.path}</span>
        {file.status !== 'modified' && <span className="file-status">{file.status}</span>}
        <span className="counts">
          <span className="plus">+{file.additions}</span> <span className="minus">−{file.deletions}</span>
        </span>
      </summary>
      {file.binary ? (
        <p className="binary">This is a binary file, so there are no lines to show.</p>
      ) : (
        <div className="scroll" tabIndex={0} role="region" aria-label={`Changes in ${file.path}`}>
          <table>
            <tbody>
              {file.hunks.map((hunk) => [
                <tr key={hunk.header} className="hunk">
                  <td colSpan={4}>{hunk.header}</td>
                </tr>,
                ...hunk.lines.map((line, i) => (
                  <Line
                    key={`${hunk.header}${i}`}
                    line={line}
                    flagged={line.kind === 'add' && flaggedLines.has(line.after)}
                  />
                )),
              ])}
            </tbody>
          </table>
        </div>
      )}
    </details>
  )
}

export function Diff({ files, flags }: { files: FileDiff[]; flags: ReviewFlag[] }) {
  return files.map((file) => (
    <File key={file.path} file={file} flags={flags.filter(({ path }) => path === file.path)} />
  ))
}
