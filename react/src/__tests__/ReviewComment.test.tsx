import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReviewComment from '../components/ReviewComment/ReviewComment';
import type { ReviewComment as ReviewCommentType } from '../types/review.types';

const mockSetCommentStatus = jest.fn();

jest.mock('../context/ReviewContext', () => ({
  useReviewContext: () => ({ setCommentStatus: mockSetCommentStatus, target: null }),
}));

const finding = (overrides: Partial<ReviewCommentType> = {}): ReviewCommentType => ({
  id: 'c1',
  filePath: 'reactjs/src/components/dialog/styles.module.css',
  line: 20,
  severity: 'warning',
  summary: 'Duplicate keyframes',
  explanation: 'Both `.dialog` and `.toast` define the same animation.',
  suggestedFix: 'Share one keyframe:\n```css\n@keyframes fadeSlideIn {}\n```',
  status: 'pending',
  ...overrides,
});

afterEach(() => mockSetCommentStatus.mockReset());

describe('ReviewComment', () => {
  it('shows a suggested fix as a code block, not raw Markdown', () => {
    render(<ReviewComment comment={finding()} />);

    expect(screen.queryByText(/```/)).not.toBeInTheDocument();
    expect(screen.getByText('@keyframes fadeSlideIn {}')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('accepts a finding', async () => {
    const user = userEvent.setup();
    render(<ReviewComment comment={finding()} />);

    await user.click(screen.getByRole('button', { name: 'Accept' }));
    expect(mockSetCommentStatus).toHaveBeenCalledWith('c1', 'accepted');
  });

  it('shows an accepted finding as accepted, with undo', async () => {
    const user = userEvent.setup();
    render(<ReviewComment comment={finding({ status: 'accepted' })} />);

    expect(screen.getByText(/accepted\. this will be posted/i)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Undo' }));
    expect(mockSetCommentStatus).toHaveBeenCalledWith('c1', 'pending');
  });

  it("doesn't offer to post an info note", () => {
    render(<ReviewComment comment={finding({ severity: 'info' })} />);

    expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument();
    expect(screen.getByText(/not posted to github/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss' })).toBeInTheDocument();
  });
});
