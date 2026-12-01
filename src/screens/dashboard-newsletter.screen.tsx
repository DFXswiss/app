import { useSessionContext } from '@dfx.swiss/react';
import { SpinnerSize, StyledLoadingSpinner } from '@dfx.swiss/react-components';
import { useEffect, useState } from 'react';
import { ErrorHint } from 'src/components/error-hint';
import { useSettingsContext } from 'src/contexts/settings.context';
import { NewsletterListEntry } from 'src/dto/newsletter.dto';
import { useAdminGuard } from 'src/hooks/guard.hook';
import { useLayoutOptions } from 'src/hooks/layout-config.hook';
import { useNavigation } from 'src/hooks/navigation.hook';
import { useNewsletter } from 'src/hooks/newsletter.hook';
import { NEWSLETTER_STATUS_LABELS } from 'src/util/newsletter.util';

export default function DashboardNewsletterScreen(): JSX.Element {
  useAdminGuard();

  const { translate } = useSettingsContext();
  const { isLoggedIn } = useSessionContext();
  const { getNewsletters } = useNewsletter();
  const { navigate } = useNavigation();

  const [newsletters, setNewsletters] = useState<NewsletterListEntry[]>();
  const [error, setError] = useState<string>();

  useLayoutOptions({ title: translate('screens/newsletter', 'Newsletters'), noMaxWidth: true });

  useEffect(() => {
    if (!isLoggedIn) return;

    getNewsletters()
      .then(setNewsletters)
      .catch((e: Error) => setError(e.message));
  }, [isLoggedIn]);

  if (error) return <ErrorHint message={error} />;

  if (!newsletters) {
    return (
      <div className="flex justify-center items-center w-full h-96">
        <StyledLoadingSpinner size={SpinnerSize.LG} />
      </div>
    );
  }

  return (
    <div className="p-4 w-full overflow-x-auto" style={{ color: '#111827' }}>
      <table className="w-full border-collapse bg-white rounded-lg shadow-sm">
        <thead>
          <tr className="bg-dfxGray-300">
            <th className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800">
              {translate('screens/newsletter', 'Newsletter')}
            </th>
            <th className="px-4 py-3 text-left text-sm font-semibold text-dfxBlue-800">
              {translate('screens/newsletter', 'Status')}
            </th>
          </tr>
        </thead>
        <tbody>
          {newsletters.length ? (
            newsletters.map((newsletter) => (
              <tr
                key={newsletter.key}
                className="border-b border-dfxGray-300 transition-colors hover:bg-dfxGray-300 cursor-pointer"
                onClick={() => navigate(`/dashboard/newsletter/${encodeURIComponent(newsletter.key)}`)}
              >
                <td className="px-4 py-3 text-left text-sm text-dfxBlue-800 font-semibold">{newsletter.key}</td>
                <td className="px-4 py-3 text-left text-sm text-dfxBlue-800">
                  {translate('screens/newsletter', NEWSLETTER_STATUS_LABELS[newsletter.status])}
                </td>
              </tr>
            ))
          ) : (
            <tr>
              <td colSpan={2} className="px-4 py-3 text-center text-dfxGray-700">
                {translate('screens/newsletter', 'No newsletters')}
              </td>
            </tr>
          )}
        </tbody>
      </table>
    </div>
  );
}
