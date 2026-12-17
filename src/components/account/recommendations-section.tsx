import {
  AlignContent,
  Form,
  StyledButton,
  StyledButtonColor,
  StyledButtonWidth,
  StyledDataTable,
  StyledDataTableExpandableRow,
  StyledDataTableRow,
  StyledInput,
  StyledVerticalStack,
} from '@dfx.swiss/react-components';
import copy from 'copy-to-clipboard';
import { useEffect, type JSX } from 'react';
import { useForm } from 'react-hook-form';
import { ErrorHint } from 'src/components/error-hint';
import { Modal } from 'src/components/modal';
import { useSettingsContext } from 'src/contexts/settings.context';
import { useWindowContext } from 'src/contexts/window.context';
import { CreateRecommendation, Recommendation } from 'src/dto/recommendation.dto';
import {
  recommendationRules as createRecommendationRules,
  useRecommendationList,
} from 'src/hooks/recommendation-list.hook';
import { invitationLink } from 'src/util/referral-link';
import { blankedAddress, formatSwissDate } from 'src/util/utils';

interface RecommendationFormData {
  recommendedAlias: string;
  recommendedMail: string;
}

interface RecommendationsSectionProps {
  showRecommendationModal: boolean;
  setShowRecommendationModal: (show: boolean) => void;
}

export function RecommendationsSection({
  showRecommendationModal,
  setShowRecommendationModal,
}: RecommendationsSectionProps): JSX.Element {
  const {
    pendingRequests,
    invitations,
    error: recommendationError,
    createError: createRecommendationError,
    processingId: processingRecommendationId,
    confirming: isConfirmingRecommendation,
    creating: isCreatingRecommendation,
    load: loadRecommendations,
    create,
    act,
    clearError,
  } = useRecommendationList();
  const { width } = useWindowContext();
  const { translate, translateError } = useSettingsContext();

  const {
    control: recommendationControl,
    formState: { errors: recommendationErrors, isValid: isRecommendationFormValid },
    handleSubmit: handleRecommendationSubmit,
    reset: resetRecommendationForm,
  } = useForm<RecommendationFormData>({ mode: 'onTouched' });

  const recommendationRules = createRecommendationRules();

  // A failed load shows nothing on this page: the sections keep what they showed.
  useEffect(() => {
    void loadRecommendations();
  }, []);

  function openRecommendationModal(): void {
    clearError();
    setShowRecommendationModal(true);
  }

  function closeRecommendationModal(): void {
    setShowRecommendationModal(false);
    resetRecommendationForm();
    clearError();
  }

  function onRecommendationSubmit(data: CreateRecommendation): void {
    void create(data, () => {
      resetRecommendationForm();
      closeRecommendationModal();
    });
  }

  function handleRecommendationAction(recommendation: Recommendation, confirm: boolean): void {
    void act(recommendation, confirm);
  }

  return (
    <>
      {/* Pending Recommendation Requests */}
      {pendingRequests.length > 0 && (
        <StyledDataTable
          label={translate('screens/recommendation', 'Pending Requests')}
          alignContent={AlignContent.RIGHT}
          showBorder
          minWidth={false}
        >
          {pendingRequests.map((recommendation) => (
            <StyledDataTableRow key={recommendation.id} label={`${recommendation.name} (${recommendation.mail})`}>
              <div className="flex justify-end gap-2">
                <StyledButton
                  width={StyledButtonWidth.MIN}
                  color={StyledButtonColor.WHITE}
                  label={translate('general/actions', 'Confirm')}
                  onClick={() => handleRecommendationAction(recommendation, true)}
                  disabled={processingRecommendationId !== undefined}
                  isLoading={processingRecommendationId === recommendation.id && isConfirmingRecommendation}
                  deactivateMargin
                />
                <StyledButton
                  width={StyledButtonWidth.MIN}
                  color={StyledButtonColor.GRAY_OUTLINE}
                  label={translate('general/actions', 'Reject')}
                  onClick={() => handleRecommendationAction(recommendation, false)}
                  disabled={processingRecommendationId !== undefined}
                  isLoading={processingRecommendationId === recommendation.id && !isConfirmingRecommendation}
                  deactivateMargin
                />
              </div>
            </StyledDataTableRow>
          ))}
        </StyledDataTable>
      )}

      {/* Invitations List */}
      {invitations.length > 0 && (
        <StyledDataTable
          label={translate('screens/recommendation', 'Your Invitations')}
          alignContent={AlignContent.RIGHT}
          showBorder
          minWidth={false}
        >
          {invitations.map((recommendation) => {
            const items = [];

            if (recommendation.mail)
              items.push({
                label: translate('screens/kyc', 'Email'),
                text: recommendation.mail,
              });

            const code = recommendation.code;
            if (code) {
              const link = invitationLink(code);

              items.push(
                ...[
                  {
                    label: translate('screens/recommendation', 'Code'),
                    text: code,
                    onClick: () => copy(code),
                    isCopy: true,
                  },
                  {
                    label: translate('screens/payment', 'Link'),
                    text: blankedAddress(link, { width }),
                    onClick: () => copy(link),
                    isCopy: true,
                  },
                ],
              );
            }

            if (recommendation.expirationDate) {
              items.push({
                label: translate('screens/payment', 'Expiry date'),
                text: formatSwissDate(recommendation.expirationDate),
              });
            }

            return (
              <StyledDataTableExpandableRow
                key={recommendation.id}
                label={recommendation.name ?? ''}
                expansionItems={items}
              >
                <p>{translate('screens/recommendation', recommendation.status)}</p>
              </StyledDataTableExpandableRow>
            );
          })}
        </StyledDataTable>
      )}

      {recommendationError && <ErrorHint message={recommendationError} />}

      {/* Create Invitation Button */}
      <StyledButton
        width={StyledButtonWidth.FULL}
        color={StyledButtonColor.RED}
        label={translate('screens/recommendation', 'Create Invitation')}
        onClick={openRecommendationModal}
        disabled={processingRecommendationId !== undefined}
      />

      {/* Create Recommendation Modal */}
      <Modal isOpen={showRecommendationModal} onClose={closeRecommendationModal}>
        <StyledVerticalStack gap={6} full>
          <p className="text-dfxGray-700">{translate('screens/recommendation', 'Who would you like to invite?')}</p>

          <Form
            control={recommendationControl}
            rules={recommendationRules}
            errors={recommendationErrors}
            onSubmit={handleRecommendationSubmit(onRecommendationSubmit)}
            translate={translateError}
          >
            <StyledVerticalStack gap={4} full>
              <StyledInput
                name="recommendedAlias"
                label={translate('screens/kyc', 'Name')}
                placeholder={translate('screens/kyc', 'John Doe')}
                full
              />
              <StyledInput
                name="recommendedMail"
                label={translate('screens/kyc', 'Email')}
                placeholder={translate('screens/kyc', 'example@mail.com')}
                full
              />

              {createRecommendationError && <ErrorHint message={createRecommendationError} />}

              <StyledButton
                type="submit"
                width={StyledButtonWidth.FULL}
                color={StyledButtonColor.BLUE}
                label={translate('screens/recommendation', 'Create Invitation')}
                onClick={handleRecommendationSubmit(onRecommendationSubmit)}
                disabled={!isRecommendationFormValid}
                isLoading={isCreatingRecommendation}
              />

              <StyledButton
                label={translate('general/actions', 'Cancel')}
                onClick={closeRecommendationModal}
                width={StyledButtonWidth.FULL}
                color={StyledButtonColor.STURDY_WHITE}
              />
            </StyledVerticalStack>
          </Form>
        </StyledVerticalStack>
      </Modal>
    </>
  );
}
