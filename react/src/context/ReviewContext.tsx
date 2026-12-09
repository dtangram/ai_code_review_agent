import { createContext, useContext, type ReactNode } from 'react';
import { useAgentReview } from '../hooks/useAgentReview';

// Whatever useAgentReview returns, so the two never drift apart
type ReviewContextValue = ReturnType<typeof useAgentReview>;

const ReviewContext = createContext<ReviewContextValue | undefined>(undefined);

interface ReviewProviderProps {
  children: ReactNode;
}

export const ReviewProvider = ({ children }: ReviewProviderProps): JSX.Element => {
  const value = useAgentReview();
  return <ReviewContext.Provider value={value}>{children}</ReviewContext.Provider>;
};

export const useReviewContext = (): ReviewContextValue => {
  const context = useContext(ReviewContext);
  if (!context) {
    throw new Error('useReviewContext must be used within a ReviewProvider');
  }
  return context;
};

export default ReviewProvider;
