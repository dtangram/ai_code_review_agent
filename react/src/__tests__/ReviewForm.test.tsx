import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ReviewForm from '../components/ReviewForm/ReviewForm';
import { ReviewProvider } from '../context/ReviewContext';

const mockRepos = ['dtangram/heroLog-heroku', 'dtangram/ai-code-review-agent'];
const mockPulls = [
  { number: 70, title: 'Added CSS file to dialog folder', state: 'merged', updatedAt: '2026-12-08T14:26:00Z' },
  { number: 72, title: 'Header spacing', state: 'open', updatedAt: '2026-12-09T10:00:00Z' },
];

const mockFetch = (pullsOk = true): void => {
  global.fetch = jest.fn((url: string) => {
    if (url.endsWith('/pulls')) {
      return Promise.resolve({ ok: pullsOk, json: async () => ({ pulls: mockPulls }) });
    }
    return Promise.resolve({ ok: true, json: async () => ({ repos: mockRepos }) });
  }) as jest.Mock;
};

afterEach(() => {
  jest.resetAllMocks();
});

const renderWithProvider = (): void => {
  render(
    <ReviewProvider>
      <ReviewForm />
    </ReviewProvider>
  );
};

const chooseRepo = async (user: ReturnType<typeof userEvent.setup>): Promise<void> => {
  await waitFor(() => {
    expect(screen.getByRole('option', { name: mockRepos[0] })).toBeInTheDocument();
  });
  await user.selectOptions(screen.getByLabelText(/repository/i), mockRepos[0]);
};

describe('ReviewForm', () => {
  it('renders accessible labeled controls for repository and pull request', () => {
    mockFetch();
    renderWithProvider();

    expect(screen.getByLabelText(/repository/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/pull request/i)).toBeInTheDocument();
  });

  it('populates the repository dropdown from the allowed-repos endpoint', async () => {
    mockFetch();
    renderWithProvider();

    await waitFor(() => {
      expect(screen.getByRole('option', { name: mockRepos[0] })).toBeInTheDocument();
    });
    expect(screen.getByRole('option', { name: mockRepos[1] })).toBeInTheDocument();
  });

  it('lists the repo\'s pull requests by title, so nobody has to know the number', async () => {
    mockFetch();
    const user = userEvent.setup();
    renderWithProvider();

    await chooseRepo(user);

    expect(await screen.findByRole('option', { name: '#70 · Added CSS file to dialog folder (merged)' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: '#72 · Header spacing' })).toBeInTheDocument();
  });

  it('disables submit until a repository and pull request are chosen', async () => {
    mockFetch();
    const user = userEvent.setup();
    renderWithProvider();

    const submitButton = screen.getByRole('button', { name: /start review/i });
    expect(submitButton).toBeDisabled();

    await chooseRepo(user);
    expect(submitButton).toBeDisabled();

    await screen.findByRole('option', { name: /#72/ });
    await user.selectOptions(screen.getByLabelText(/pull request/i), '72');
    expect(submitButton).toBeEnabled();
  });

  it('falls back to typing a number when the pull request list fails to load', async () => {
    mockFetch(false);
    const user = userEvent.setup();
    renderWithProvider();

    await chooseRepo(user);

    const input = await screen.findByRole('textbox', { name: /pull request/i });
    expect(screen.getByText(/enter the number from GitHub/i)).toBeInTheDocument();
    await user.type(input, '70');
    expect(screen.getByRole('button', { name: /start review/i })).toBeEnabled();
  });
});
