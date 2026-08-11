package dev.scenariodriven.compose

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.launch

/** Generic Android host; projected consumers provide only an authority asset binding. */
abstract class AuthorityBackedComposeActivity : ComponentActivity() {
  protected abstract val authorityAsset: String
  protected open val platformOrigin: String = "http://10.0.2.2:43137"
  override fun onCreate(savedInstanceState: Bundle?) { super.onCreate(savedInstanceState); val application = ConsumerUiApplication.admitAuthority(assets.open(authorityAsset).bufferedReader().readText()); setContent { MaterialTheme { AuthorityBackedComposeApplication(application, HttpUiPlatformGateway(platformOrigin)) } } }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable fun AuthorityBackedComposeApplication(application: ConsumerUiApplication, gateway: UiPlatformGateway) {
  val state = remember(application.applicationId) { UiStateStore(application.interaction) }
  val executor = remember(application.applicationId) { UiOperationExecutor(application.interaction, state, gateway) }
  val dispatcher = remember(application.applicationId) { UiActionDispatcher(application.interaction, state, executor) }
  val collections = remember(application.applicationId) { UiCollectionProjector(application.interaction, state) }
  val view = application.presentation.views.first { it.viewId == application.interaction.startViewId }
  Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp).testTag("application:${application.applicationId}"), verticalArrangement = Arrangement.spacedBy(16.dp)) {
    Text(application.title, Modifier.testTag("presentation:page-title"), style = MaterialTheme.typography.headlineLarge, fontWeight = FontWeight.Bold)
    Text(application.experience.promise, style = MaterialTheme.typography.bodyMedium)
    view.regions.forEach { region -> ElevatedCard(Modifier.fillMaxWidth().testTag("region:${region.regionId}")) { Column(Modifier.padding(16.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) { Text(region.title, Modifier.testTag("region-title:${region.regionId}"), style = MaterialTheme.typography.titleLarge); region.elements.filter { it.semanticKind != "action" }.forEach { reference -> SemanticItem(reference, application.interaction, state, dispatcher, collections) }; FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.testTag("action-flow:${region.regionId}")) { region.elements.filter { it.semanticKind == "action" }.forEach { reference -> SemanticItem(reference, application.interaction, state, dispatcher, collections) } } } } }
  }
}

@Composable private fun SemanticItem(reference: UiSemanticReference, interaction: InteractionAuthority, state: UiStateStore, dispatcher: UiActionDispatcher, collections: UiCollectionProjector) {
  when (val value = interaction.resolveDefinition(reference)) {
    is UiInformation -> Text(value.content, Modifier.semantics { contentDescription = value.accessibleName }.testTag("information:${value.informationId}"))
    is UiInput -> InputItem(value, state)
    is UiAction -> ActionItem(value, dispatcher)
    is UiFeedback -> FeedbackItem(value, interaction, state)
    is UiCollection -> CollectionItem(value, collections)
  }
}

@Composable private fun InputItem(value: UiInput, state: UiStateStore) {
  Column { OutlinedTextField(value = state.inputs[value.stateId] ?: "", onValueChange = { state.updateInput(value.stateId, it) }, label = { Text(value.label) }, minLines = if (value.inputIntent == "structured-text") 6 else 1, modifier = Modifier.fillMaxWidth().semantics { contentDescription = value.accessibleName }.testTag("input:${value.inputId}")); state.validation.values.filter { it.stateId == value.stateId }.forEach { Text(it.message, Modifier.semantics { contentDescription = it.message }.testTag("validation:${it.validationId}"), color = MaterialTheme.colorScheme.error) } }
}
@Composable private fun ActionItem(value: UiAction, dispatcher: UiActionDispatcher) { val scope = rememberCoroutineScope(); if (value.importance == "primary") Button(onClick = { scope.launch { dispatcher.dispatch(value) } }, enabled = dispatcher.isAvailable(value), modifier = Modifier.semantics { contentDescription = value.accessibleName }.testTag("action:${value.actionId}")) { Text(value.label) } else OutlinedButton(onClick = { scope.launch { dispatcher.dispatch(value) } }, enabled = dispatcher.isAvailable(value), modifier = Modifier.semantics { contentDescription = value.accessibleName }.testTag("action:${value.actionId}")) { Text(value.label) } }
@Composable private fun FeedbackItem(value: UiFeedback, interaction: InteractionAuthority, state: UiStateStore) { val display = state.resolve(interaction.state(value.stateId)).display(); Column(Modifier.semantics(mergeDescendants = true) { contentDescription = value.accessibleName; stateDescription = display }.testTag("feedback:${value.feedbackId}")) { Text(value.label, fontWeight = FontWeight.Bold); Text(display) } }
@Composable private fun CollectionItem(value: UiCollection, collections: UiCollectionProjector) { val rows = collections.project(value); Column(Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).semantics { contentDescription = value.accessibleName }.testTag("collection:${value.collectionId}")) { Text(value.label, fontWeight = FontWeight.Bold); Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { value.fields.forEach { Text(it.label, Modifier.width(180.dp), fontWeight = FontWeight.Bold) } }; rows.forEachIndexed { rowIndex, row -> Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) { value.fields.forEach { field -> val display = row.atPath(field.path).display(); Text(display, Modifier.width(180.dp).semantics { stateDescription = display }.testTag("collection:${value.collectionId}:row:$rowIndex:field:${field.fieldId}")) } } } } }
