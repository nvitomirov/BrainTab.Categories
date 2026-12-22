using BrainTab.Categories.Application.Abstractions;
using BrainTab.Categories.Application.Exceptions;
using BrainTab.Categories.Application.Rounds.Commands.SaveAnswer;
using FluentAssertions;
using NUnit.Framework;

namespace BrainTab.Categories.Application.UnitTests.Rounds;

public sealed class SaveAnswerHandlerTests
{
    private readonly Guid _participant = Guid.NewGuid();

    [Test]
    public async Task Save_AcceptsOneHundredSerbianCharacters()
    {
        var store = new CapturingStore();
        var handler = new SaveAnswerHandler(new Player(_participant), store, TimeProvider.System);
        var answer = new string('ž', 100);

        await handler.HandleAsync("ABC123", Guid.NewGuid(), "city", answer, Guid.NewGuid(), default);

        store.Command.Should().NotBeNull();
        store.Command!.Answer.Should().Be(answer);
    }

    [Test]
    public async Task Save_RejectsMoreThanOneHundredCharactersBeforeStorage()
    {
        var store = new CapturingStore();
        var handler = new SaveAnswerHandler(new Player(_participant), store, TimeProvider.System);

        Func<Task> save = () => handler.HandleAsync("ABC123", Guid.NewGuid(), "city",
            new string('ž', 101), Guid.NewGuid(), default);

        (await save.Should().ThrowAsync<ApplicationRequestException>()).Which.Failure
            .Should().Be(ApplicationRequestFailure.Invalid);
        store.Command.Should().BeNull();
    }

    [Test]
    public async Task Save_RejectsOversizedColumnIdWithAStableCodeBeforeStorage()
    {
        var store = new CapturingStore();
        var handler = new SaveAnswerHandler(new Player(_participant), store, TimeProvider.System);

        Func<Task> save = () => handler.HandleAsync("ABC123", Guid.NewGuid(), new string('k', 65),
            "Atina", Guid.NewGuid(), default);

        var error = (await save.Should().ThrowAsync<ApplicationRequestException>()).Which;
        error.Failure.Should().Be(ApplicationRequestFailure.Invalid);
        error.Code.Should().Be("COLUMN_ID_TOO_LONG");
        store.Command.Should().BeNull();
    }

    private sealed record Player(Guid? Id) : ICurrentParticipant;

    private sealed class CapturingStore : ISaveAnswerStore
    {
        public SaveAnswerCommand? Command { get; private set; }

        public Task<SavedAnswerResult> SaveAsync(SaveAnswerCommand command,
            Func<BrainTab.Categories.Domain.Rounds.Round, Guid, int, SavedAnswerResult> edit,
            CancellationToken cancellationToken)
        {
            Command = command;
            return Task.FromResult(new SavedAnswerResult(command.CommandId, command.RoomCode, command.RoundId,
                command.ColumnId, command.ParticipantId, command.Answer, DateTimeOffset.UnixEpoch, 1));
        }
    }
}
